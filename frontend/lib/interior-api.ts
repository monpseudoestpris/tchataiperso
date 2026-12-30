import { readOfflineMode } from "@/lib/offline-mode";

export type InteriorRoomType =
  | "living_room"
  | "kitchen"
  | "bathroom"
  | "bedroom"
  | "office"
  | "dining_room"
  | "hallway"
  | "outdoor"
  | "other";

export type InteriorAssetKind = "photo" | "floorplan";

export type InteriorMaterialCategory =
  | "paint"
  | "tile"
  | "flooring"
  | "wallpaper"
  | "sofa"
  | "table"
  | "chair"
  | "bookshelf"
  | "storage"
  | "bed"
  | "furniture"
  | "bathtub"
  | "shower"
  | "vanity"
  | "toilet"
  | "faucet"
  | "kitchen_unit"
  | "appliance"
  | "door_window"
  | "lighting"
  | "fabric"
  | "plant"
  | "decor"
  | "outdoor_item"
  | "inspiration";

export type InteriorEditMode = "targeted" | "full";
export type InteriorResolution = "1K" | "2K" | "4K";
export type InteriorPaletteRole = "dominant" | "secondary" | "accent" | "neutral";
export type InteriorGoalId =
  | "add_decor"
  | "restyle_surfaces"
  | "rearrange_furniture"
  | "lighting_ambiance"
  | "declutter_stage"
  | "full_renovation";

export const INTERIOR_GOAL_OPTIONS: ReadonlyArray<{
  id: InteriorGoalId;
  label: string;
  hint: string;
  suggestFullMode?: boolean;
}> = [
  { id: "add_decor", label: "Ajouter de la déco", hint: "Plantes, cadres, tapis, coussins, accessoires (zéro travaux)" },
  { id: "restyle_surfaces", label: "Couleurs & Revêtements", hint: "Peinture, carrelage, parquet, crédence" },
  { id: "rearrange_furniture", label: "Réaménager / Meubles", hint: "Remplacer ou déplacer le mobilier et la circulation" },
  { id: "lighting_ambiance", label: "Éclairage & Ambiance", hint: "Luminaires, rideaux, lumière chaleureuse" },
  { id: "declutter_stage", label: "Épurer / Home staging", hint: "Désencombrer et valoriser les volumes" },
  { id: "full_renovation", label: "Tout refaire", hint: "Rénovation globale sols, murs, meubles et déco", suggestFullMode: true },
];

export type InteriorHarmonyMode =
  | "neutrals_accent"
  | "black_white"
  | "monochrome"
  | "analogous"
  | "complementary"
  | "triad"
  | "custom";

export interface InteriorPaletteEntry {
  role: InteriorPaletteRole;
  hex: string;
  label: string;
}

export interface InteriorPlanPoint {
  x: number;
  y: number;
}

export type InteriorPlanShape =
  | { id: string; kind: "wall" | "door" | "window"; a: InteriorPlanPoint; b: InteriorPlanPoint }
  | { id: string; kind: "furniture"; x: number; y: number; w: number; h: number; label: string }
  | { id: string; kind: "freehand"; points: InteriorPlanPoint[] }
  | { id: string; kind: "text"; x: number; y: number; text: string };

export interface InteriorArtisanIssue {
  trade: string;
  severity: "low" | "medium" | "high";
  title: string;
  problem: string;
  solution: string;
}

export interface InteriorArtisanAudit {
  verdict: "easy" | "feasible_with_care" | "complex" | "risky";
  verdict_label: string;
  feasibility_score: number;
  work_level: string;
  summary: string;
  issues: InteriorArtisanIssue[];
  work_order: string[];
  budget_hint: string;
}

export interface InteriorRoomSummary {
  id: string;
  project_id: string;
  name: string;
  room_type: InteriorRoomType;
  notes: string;
  room_description: string;
  floorplan_shapes: InteriorPlanShape[];
  primary_asset_id: string | null;
  color_palette: InteriorPaletteEntry[];
  assets_count: number;
  renders_count: number;
  created_at: string | null;
  updated_at: string | null;
}

export interface InteriorProject {
  id: string;
  title: string;
  description: string;
  rooms: InteriorRoomSummary[];
  created_at: string | null;
  updated_at: string | null;
}

export interface InteriorRoomAsset {
  id: string;
  room_id: string;
  kind: InteriorAssetKind;
  label: string;
  mime_type: string;
  width: number;
  height: number;
  size_bytes: number;
  url: string;
  created_at: string | null;
}

export interface InteriorMaterial {
  id: string;
  name: string;
  category: InteriorMaterialCategory;
  color_hex: string | null;
  dimensions: string | null;
  notes: string;
  mime_type: string | null;
  width: number;
  height: number;
  size_bytes: number;
  url: string | null;
  created_at: string | null;
  updated_at: string | null;
}

export interface InteriorProposal {
  id: string;
  title: string;
  summary: string;
  prompt: string;
  edit_mode: InteriorEditMode;
  palette_hex: string[];
  material_ids: string[];
  recommended_resolution: InteriorResolution;
}

export interface InteriorChatMessage {
  id: string;
  room_id: string;
  role: "user" | "assistant";
  content: string;
  proposals: InteriorProposal[];
  model_used: string;
  created_at: string | null;
}

export interface InteriorRender {
  id: string;
  room_id: string;
  base_asset_id: string | null;
  parent_render_id: string | null;
  title: string;
  prompt: string;
  edit_mode: InteriorEditMode;
  resolution: InteriorResolution;
  aspect_ratio: string;
  material_ids: string[];
  include_floorplan: boolean;
  model_used: string;
  mime_type: string;
  width: number;
  height: number;
  size_bytes: number;
  is_favorite: boolean;
  url: string;
  created_at: string | null;
}

export interface InteriorRoomDetail extends InteriorRoomSummary {
  assets: InteriorRoomAsset[];
  materials: InteriorMaterial[];
  messages: InteriorChatMessage[];
  renders: InteriorRender[];
}

export const INTERIOR_ROOM_TYPE_LABELS: Readonly<Record<InteriorRoomType, string>> = {
  living_room: "Salon",
  kitchen: "Cuisine",
  bathroom: "Salle de bain",
  bedroom: "Chambre",
  office: "Bureau",
  dining_room: "Salle à manger",
  hallway: "Entrée / Couloir",
  outdoor: "Terrasse / Jardin",
  other: "Autre lieu",
};

export const INTERIOR_MATERIAL_CATEGORY_LABELS: Readonly<Record<InteriorMaterialCategory, string>> = {
  paint: "Peinture",
  tile: "Carrelage / Faïence",
  flooring: "Sol / Parquet",
  wallpaper: "Papier peint / Enduit",
  sofa: "Canapé / Fauteuil",
  table: "Table / Bureau",
  chair: "Chaise / Tabouret",
  bookshelf: "Bibliothèque / Étagère",
  storage: "Buffet / TV / Rangement",
  bed: "Lit / Dressing",
  furniture: "Autre meuble",
  bathtub: "Baignoire",
  shower: "Douche / Paroi",
  vanity: "Meuble vasque / Lavabo",
  toilet: "WC / Sanitaire",
  faucet: "Robinetterie / Sèche-serv.",
  kitchen_unit: "Cuisine / Îlot / Plan",
  appliance: "Électroménager / Évier",
  door_window: "Porte / Verrière",
  lighting: "Luminaire",
  fabric: "Rideaux / Tapis / Tissu",
  plant: "Plante / Végétal",
  decor: "Déco / Tableau / Miroir",
  outdoor_item: "Extérieur / Terrasse",
  inspiration: "Inspiration",
};

export const INTERIOR_MATERIAL_CATEGORY_GROUPS: ReadonlyArray<{
  label: string;
  categories: ReadonlyArray<InteriorMaterialCategory>;
}> = [
  { label: "Revêtements & Couleurs", categories: ["paint", "tile", "flooring", "wallpaper"] },
  { label: "Séjour, Bureau & Chambre", categories: ["sofa", "table", "chair", "bookshelf", "storage", "bed", "furniture"] },
  { label: "Salle de bain & Eau", categories: ["bathtub", "shower", "vanity", "toilet", "faucet"] },
  { label: "Cuisine", categories: ["kitchen_unit", "appliance"] },
  { label: "Lumière, Textiles & Déco", categories: ["door_window", "lighting", "fabric", "plant", "decor", "outdoor_item", "inspiration"] },
];

export const INTERIOR_NEUTRAL_SWATCHES: ReadonlyArray<{ hex: string; label: string }> = [
  { hex: "#FFFFFF", label: "Blanc pur" },
  { hex: "#F5F2EB", label: "Blanc craie" },
  { hex: "#E7DFD1", label: "Lin naturel" },
  { hex: "#CFC6B8", label: "Greige doux" },
  { hex: "#B9BDC2", label: "Gris perle" },
  { hex: "#7E848C", label: "Gris galet" },
  { hex: "#4B525C", label: "Ardoise" },
  { hex: "#2A2E35", label: "Anthracite" },
  { hex: "#141619", label: "Noir mat" },
  { hex: "#000000", label: "Noir profond" },
  { hex: "#C8A986", label: "Chêne clair" },
  { hex: "#6F4E37", label: "Noyer chaud" },
];

export function hslToHex(h: number, s: number, l: number): string {
  const hue = ((h % 360) + 360) % 360;
  const sat = Math.max(0, Math.min(100, s)) / 100;
  const lig = Math.max(0, Math.min(100, l)) / 100;
  const c = (1 - Math.abs(2 * lig - 1)) * sat;
  const x = c * (1 - Math.abs(((hue / 60) % 2) - 1));
  const m = lig - c / 2;
  let r = 0;
  let g = 0;
  let b = 0;
  if (hue < 60) {
    r = c;
    g = x;
  } else if (hue < 120) {
    r = x;
    g = c;
  } else if (hue < 180) {
    g = c;
    b = x;
  } else if (hue < 240) {
    g = x;
    b = c;
  } else if (hue < 300) {
    r = x;
    b = c;
  } else {
    r = c;
    b = x;
  }
  const toByte = (v: number) => Math.round((v + m) * 255).toString(16).padStart(2, "0");
  return `#${toByte(r)}${toByte(g)}${toByte(b)}`.toUpperCase();
}

export function hexToHsl(hex: string): { h: number; s: number; l: number } {
  const clean = hex.trim().replace(/^#/, "");
  if (!/^[0-9A-Fa-f]{6}$/.test(clean)) return { h: 120, s: 25, l: 50 };
  const r = parseInt(clean.slice(0, 2), 16) / 255;
  const g = parseInt(clean.slice(2, 4), 16) / 255;
  const b = parseInt(clean.slice(4, 6), 16) / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  const d = max - min;
  if (d === 0) return { h: 0, s: 0, l: Math.round(l * 100) };
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h = 0;
  if (max === r) h = (g - b) / d + (g < b ? 6 : 0);
  else if (max === g) h = (b - r) / d + 2;
  else h = (r - g) / d + 4;
  return { h: Math.round(h * 60), s: Math.round(s * 100), l: Math.round(l * 100) };
}

export function buildInteriorHarmonyPalette(
  baseHex: string,
  mode: InteriorHarmonyMode,
): InteriorPaletteEntry[] {
  const { h, s, l } = hexToHsl(baseHex);
  const clampedS = Math.max(8, Math.min(82, s));
  const clampedL = Math.max(18, Math.min(85, l));

  if (mode === "black_white") {
    return [
      { role: "dominant", hex: "#F7F6F2", label: "Blanc cassé (60 %)" },
      { role: "secondary", hex: "#2A2E35", label: "Anthracite (30 %)" },
      { role: "accent", hex: "#111317", label: "Noir mat (10 %)" },
      { role: "neutral", hex: "#C9CDD2", label: "Gris perle" },
    ];
  }
  if (mode === "neutrals_accent") {
    const accentHex = s < 10 ? "#16181D" : hslToHex(h, Math.min(72, Math.max(28, s)), Math.min(58, Math.max(32, l)));
    return [
      { role: "dominant", hex: "#F5F2EB", label: "Blanc craie (60 %)" },
      { role: "secondary", hex: "#D6CEC0", label: "Lin / Greige (30 %)" },
      { role: "accent", hex: accentHex, label: "Accent choisi (10 %)" },
      { role: "neutral", hex: "#2B2F36", label: "Contraste sombre" },
    ];
  }
  if (mode === "monochrome") {
    return [
      { role: "dominant", hex: hslToHex(h, Math.round(clampedS * 0.35), 90), label: "Clair (60 %)" },
      { role: "secondary", hex: hslToHex(h, Math.round(clampedS * 0.75), clampedL), label: "Base (30 %)" },
      { role: "accent", hex: hslToHex(h, Math.min(85, clampedS + 10), Math.max(22, clampedL - 22)), label: "Profond (10 %)" },
      { role: "neutral", hex: "#F5F2EB", label: "Neutre clair" },
    ];
  }
  if (mode === "analogous") {
    return [
      { role: "dominant", hex: "#F5F2EB", label: "Base murale (60 %)" },
      { role: "secondary", hex: hslToHex(h, clampedS, clampedL), label: "Teinte principale (30 %)" },
      { role: "accent", hex: hslToHex((h + 32) % 360, Math.min(78, clampedS + 6), Math.max(30, clampedL - 10)), label: "Analogue (10 %)" },
      { role: "neutral", hex: hslToHex((h + 330) % 360, Math.round(clampedS * 0.4), 76), label: "Liaison douce" },
    ];
  }
  if (mode === "complementary") {
    return [
      { role: "dominant", hex: "#F4F1EA", label: "Base neutre (60 %)" },
      { role: "secondary", hex: hslToHex(h, Math.round(clampedS * 0.7), clampedL), label: "Principale (30 %)" },
      { role: "accent", hex: hslToHex((h + 180) % 360, Math.min(75, clampedS + 8), Math.max(32, clampedL - 6)), label: "Complémentaire (10 %)" },
      { role: "neutral", hex: "#2A2E35", label: "Anthracite" },
    ];
  }
  if (mode === "triad") {
    return [
      { role: "dominant", hex: "#F6F3EC", label: "Neutre lumineux (60 %)" },
      { role: "secondary", hex: hslToHex(h, Math.round(clampedS * 0.7), clampedL), label: "Teinte 1 (30 %)" },
      { role: "accent", hex: hslToHex((h + 120) % 360, Math.round(clampedS * 0.7), Math.max(34, clampedL - 8)), label: "Teinte 2 (10 %)" },
      { role: "neutral", hex: hslToHex((h + 240) % 360, Math.round(clampedS * 0.5), 42), label: "Touche 3" },
    ];
  }
  return [
    { role: "dominant", hex: baseHex.toUpperCase(), label: "Dominante (60 %)" },
    { role: "secondary", hex: "#D6CEC0", label: "Secondaire (30 %)" },
    { role: "accent", hex: "#16181D", label: "Accent (10 %)" },
  ];
}

function baseHeaders(extra?: Record<string, string>): Record<string, string> {
  const h: Record<string, string> = { ...(extra || {}) };
  if (readOfflineMode()) {
    h["X-Clair-Offline"] = "1";
  }
  return h;
}

async function parseApiJson<T>(res: Response): Promise<T> {
  const text = await res.text();
  let data: unknown = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = null;
  }
  if (!res.ok) {
    const obj = data && typeof data === "object" ? (data as Record<string, unknown>) : null;
    const detail = obj && typeof obj.detail === "string" ? obj.detail : null;
    const msg = obj && typeof obj.message === "string" ? obj.message : null;
    throw new Error(detail || msg || `Erreur serveur (${res.status})`);
  }
  return data as T;
}

export async function listInteriorProjects(): Promise<InteriorProject[]> {
  const res = await fetch("/api/interior/projects", {
    credentials: "include",
    headers: baseHeaders(),
  });
  const data = await parseApiJson<{ projects: InteriorProject[] }>(res);
  return data.projects || [];
}

export async function createInteriorProject(title: string, description = ""): Promise<InteriorProject> {
  const res = await fetch("/api/interior/projects", {
    method: "POST",
    credentials: "include",
    headers: baseHeaders({ "Content-Type": "application/json" }),
    body: JSON.stringify({ title, description }),
  });
  const data = await parseApiJson<{ project: InteriorProject }>(res);
  return data.project;
}

export async function deleteInteriorProject(projectId: string): Promise<void> {
  const res = await fetch(`/api/interior/projects/${encodeURIComponent(projectId)}`, {
    method: "DELETE",
    credentials: "include",
    headers: baseHeaders(),
  });
  await parseApiJson(res);
}

export async function createInteriorRoom(
  projectId: string,
  payload: { name: string; room_type: InteriorRoomType; notes?: string; color_palette?: InteriorPaletteEntry[] },
): Promise<InteriorRoomDetail> {
  const res = await fetch(`/api/interior/projects/${encodeURIComponent(projectId)}/rooms`, {
    method: "POST",
    credentials: "include",
    headers: baseHeaders({ "Content-Type": "application/json" }),
    body: JSON.stringify(payload),
  });
  const data = await parseApiJson<{ room: InteriorRoomDetail }>(res);
  return data.room;
}

export async function getInteriorRoomDetail(roomId: string, signal?: AbortSignal): Promise<InteriorRoomDetail> {
  const res = await fetch(`/api/interior/rooms/${encodeURIComponent(roomId)}`, {
    credentials: "include",
    headers: baseHeaders(),
    signal,
  });
  const data = await parseApiJson<{ room: InteriorRoomDetail }>(res);
  return data.room;
}

export async function updateInteriorRoom(
  roomId: string,
  payload: {
    name?: string;
    room_type?: InteriorRoomType;
    notes?: string;
    room_description?: string;
    floorplan_shapes?: InteriorPlanShape[];
    primary_asset_id?: string;
    color_palette?: InteriorPaletteEntry[];
  },
): Promise<InteriorRoomDetail> {
  const res = await fetch(`/api/interior/rooms/${encodeURIComponent(roomId)}`, {
    method: "PATCH",
    credentials: "include",
    headers: baseHeaders({ "Content-Type": "application/json" }),
    body: JSON.stringify(payload),
  });
  const data = await parseApiJson<{ room: InteriorRoomDetail }>(res);
  return data.room;
}

export async function deleteInteriorRoom(roomId: string): Promise<void> {
  const res = await fetch(`/api/interior/rooms/${encodeURIComponent(roomId)}`, {
    method: "DELETE",
    credentials: "include",
    headers: baseHeaders(),
  });
  await parseApiJson(res);
}

export async function uploadInteriorRoomAsset(
  roomId: string,
  file: File,
  kind: InteriorAssetKind,
  label = "",
): Promise<{ asset: InteriorRoomAsset; primary_asset_id: string | null }> {
  const form = new FormData();
  form.append("file", file);
  form.append("kind", kind);
  form.append("label", label);
  const res = await fetch(`/api/interior/rooms/${encodeURIComponent(roomId)}/assets`, {
    method: "POST",
    credentials: "include",
    headers: baseHeaders(),
    body: form,
  });
  return parseApiJson(res);
}

export async function setInteriorPrimaryAsset(
  roomId: string,
  assetId: string,
): Promise<{ asset: InteriorRoomAsset; primary_asset_id: string | null }> {
  const res = await fetch(
    `/api/interior/rooms/${encodeURIComponent(roomId)}/assets/${encodeURIComponent(assetId)}`,
    {
      method: "PATCH",
      credentials: "include",
      headers: baseHeaders({ "Content-Type": "application/json" }),
      body: JSON.stringify({ set_primary: true }),
    },
  );
  return parseApiJson(res);
}

export async function deleteInteriorRoomAsset(
  roomId: string,
  assetId: string,
): Promise<{ primary_asset_id: string | null }> {
  const res = await fetch(
    `/api/interior/rooms/${encodeURIComponent(roomId)}/assets/${encodeURIComponent(assetId)}`,
    {
      method: "DELETE",
      credentials: "include",
      headers: baseHeaders(),
    },
  );
  return parseApiJson(res);
}

export async function listInteriorMaterials(category?: InteriorMaterialCategory): Promise<InteriorMaterial[]> {
  const qs = category ? `?category=${encodeURIComponent(category)}` : "";
  const res = await fetch(`/api/interior/materials${qs}`, {
    credentials: "include",
    headers: baseHeaders(),
  });
  const data = await parseApiJson<{ materials: InteriorMaterial[] }>(res);
  return data.materials || [];
}

export async function createInteriorMaterial(payload: {
  name: string;
  category: InteriorMaterialCategory;
  color_hex?: string;
  dimensions?: string;
  notes?: string;
  file?: File | null;
}): Promise<InteriorMaterial> {
  const form = new FormData();
  form.append("name", payload.name);
  form.append("category", payload.category);
  if (payload.color_hex) form.append("color_hex", payload.color_hex);
  if (payload.dimensions) form.append("dimensions", payload.dimensions);
  if (payload.notes) form.append("notes", payload.notes);
  if (payload.file) form.append("file", payload.file);
  const res = await fetch("/api/interior/materials", {
    method: "POST",
    credentials: "include",
    headers: baseHeaders(),
    body: form,
  });
  const data = await parseApiJson<{ material: InteriorMaterial }>(res);
  return data.material;
}

export async function deleteInteriorMaterial(materialId: string): Promise<void> {
  const res = await fetch(`/api/interior/materials/${encodeURIComponent(materialId)}`, {
    method: "DELETE",
    credentials: "include",
    headers: baseHeaders(),
  });
  await parseApiJson(res);
}

export async function attachInteriorMaterial(roomId: string, materialId: string): Promise<InteriorMaterial> {
  const res = await fetch(
    `/api/interior/rooms/${encodeURIComponent(roomId)}/materials/${encodeURIComponent(materialId)}`,
    {
      method: "POST",
      credentials: "include",
      headers: baseHeaders(),
    },
  );
  const data = await parseApiJson<{ material: InteriorMaterial }>(res);
  return data.material;
}

export async function detachInteriorMaterial(roomId: string, materialId: string): Promise<void> {
  const res = await fetch(
    `/api/interior/rooms/${encodeURIComponent(roomId)}/materials/${encodeURIComponent(materialId)}`,
    {
      method: "DELETE",
      credentials: "include",
      headers: baseHeaders(),
    },
  );
  await parseApiJson(res);
}

export async function scanInteriorRoomDescription(
  roomId: string,
): Promise<{ room_description: string; model_used: string }> {
  const res = await fetch(`/api/interior/rooms/${encodeURIComponent(roomId)}/scan-description`, {
    method: "POST",
    credentials: "include",
    headers: baseHeaders(),
  });
  return parseApiJson(res);
}

export async function generateInteriorFloorplan(
  roomId: string,
): Promise<{ shapes: InteriorPlanShape[]; model_used: string }> {
  const res = await fetch(`/api/interior/rooms/${encodeURIComponent(roomId)}/generate-floorplan`, {
    method: "POST",
    credentials: "include",
    headers: baseHeaders(),
  });
  return parseApiJson(res);
}

export async function runInteriorArtisanAudit(
  roomId: string,
  payload: { render_id?: string | null; base_asset_id?: string | null },
): Promise<{ audit: InteriorArtisanAudit; model_used: string }> {
  const res = await fetch(`/api/interior/rooms/${encodeURIComponent(roomId)}/artisan-audit`, {
    method: "POST",
    credentials: "include",
    headers: baseHeaders({ "Content-Type": "application/json" }),
    body: JSON.stringify(payload),
  });
  return parseApiJson(res);
}

export async function sendInteriorArchitectMessage(
  roomId: string,
  payload: {
    message: string;
    selected_material_ids?: string[];
    include_floorplan?: boolean;
    base_asset_id?: string | null;
    color_palette?: InteriorPaletteEntry[];
    goals?: InteriorGoalId[];
  },
): Promise<{ user_message: InteriorChatMessage; assistant_message: InteriorChatMessage }> {
  const res = await fetch(`/api/interior/rooms/${encodeURIComponent(roomId)}/chat`, {
    method: "POST",
    credentials: "include",
    headers: baseHeaders({ "Content-Type": "application/json" }),
    body: JSON.stringify(payload),
  });
  return parseApiJson(res);
}

export async function clearInteriorArchitectChat(roomId: string): Promise<void> {
  const res = await fetch(`/api/interior/rooms/${encodeURIComponent(roomId)}/chat`, {
    method: "DELETE",
    credentials: "include",
    headers: baseHeaders(),
  });
  await parseApiJson(res);
}

export async function createInteriorRender(
  roomId: string,
  payload: {
    title?: string;
    prompt: string;
    base_asset_id?: string | null;
    parent_render_id?: string | null;
    edit_mode: InteriorEditMode;
    resolution: InteriorResolution;
    material_ids?: string[];
    include_floorplan?: boolean;
    palette_hex?: string[];
    camera_angle?: string | null;
    goals?: InteriorGoalId[];
  },
): Promise<InteriorRender> {
  const res = await fetch(`/api/interior/rooms/${encodeURIComponent(roomId)}/renders`, {
    method: "POST",
    credentials: "include",
    headers: baseHeaders({ "Content-Type": "application/json" }),
    body: JSON.stringify(payload),
  });
  const data = await parseApiJson<{ render: InteriorRender }>(res);
  return data.render;
}

export async function updateInteriorRender(
  renderId: string,
  payload: { is_favorite?: boolean; title?: string },
): Promise<InteriorRender> {
  const res = await fetch(`/api/interior/renders/${encodeURIComponent(renderId)}`, {
    method: "PATCH",
    credentials: "include",
    headers: baseHeaders({ "Content-Type": "application/json" }),
    body: JSON.stringify(payload),
  });
  const data = await parseApiJson<{ render: InteriorRender }>(res);
  return data.render;
}

export async function deleteInteriorRender(renderId: string): Promise<void> {
  const res = await fetch(`/api/interior/renders/${encodeURIComponent(renderId)}`, {
    method: "DELETE",
    credentials: "include",
    headers: baseHeaders(),
  });
  await parseApiJson(res);
}
