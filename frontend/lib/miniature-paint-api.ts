/**
 * Client API local pour les modèles 3D Quaternius de l'Atelier Peinture Figurines.
 * 100 % local et actif même en Mode Hors-Ligne.
 */

import { api } from "./api";
import { decodeBinaryMiniatureMesh, type MultiPartMesh3D } from "./miniature-paint-3d";

export interface QuaterniusModelSummary {
  id: string;
  name: string;
  category: "chevaliers" | "soldats" | "monstres" | "personnages";
  source_pack: string;
  format: string;
  parts_count: number;
}

const meshMemoryCache = new Map<string, MultiPartMesh3D>();

export async function listQuaternius3DModels(
  signal?: AbortSignal,
): Promise<QuaterniusModelSummary[]> {
  const res = await api<{ models: QuaterniusModelSummary[] }>(
    "/miniature-paint/models",
    { signal },
  );
  return Array.isArray(res?.models) ? res.models : [];
}

export async function fetchQuaternius3DMesh(
  modelId: string,
  signal?: AbortSignal,
): Promise<MultiPartMesh3D> {
  const cached = meshMemoryCache.get(modelId);
  if (cached) return cached;

  const response = await fetch(
    `/api/miniature-paint/models/${encodeURIComponent(modelId)}/mesh?v=2`,
    {
      method: "GET",
      credentials: "include",
      signal,
    },
  );
  if (!response.ok) {
    throw new Error(`Impossible de charger le modèle 3D (${response.status})`);
  }
  const buffer = await response.arrayBuffer();
  const decoded = decodeBinaryMiniatureMesh(modelId, buffer);
  meshMemoryCache.set(modelId, decoded);
  return decoded;
}
