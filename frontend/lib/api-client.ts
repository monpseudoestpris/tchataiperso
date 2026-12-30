/** Client HTTP léger partagé par les modules API frontend. */

export function isAbortError(error: unknown): boolean {
  return (
    (error instanceof DOMException && error.name === "AbortError") ||
    (error instanceof Error && error.name === "AbortError")
  );
}

const RAW_NETWORK_ERROR_PATTERNS = [
  /^failed to fetch$/i,
  /^load failed$/i,
  /^fetch failed$/i,
  /networkerror when attempting to fetch resource/i,
  /network request failed/i,
];

export function errorMessage(error: unknown): string {
  if (isAbortError(error)) {
    return "Opération interrompue.";
  }
  if (error instanceof Error) {
    const trimmed = error.message.trim();
    if (RAW_NETWORK_ERROR_PATTERNS.some((rx) => rx.test(trimmed))) {
      return "Connexion au serveur monClair interrompue — vos saisies locales sont préservées. Vérifiez que le service est démarré puis réessayez.";
    }
    return trimmed || "Une erreur inattendue est survenue.";
  }
  return "Une erreur inattendue est survenue.";
}

export class ApiError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
    this.name = "ApiError";
  }
}

export async function responseError(response: Response): Promise<ApiError> {
  let detail =
    response.status === 502 || response.status === 504
      ? `Le serveur a mis trop de temps à répondre (${response.status}) — une tâche longue est peut-être en cours.`
      : response.status === 503
        ? "Service momentanément occupé ou hors-ligne (503). Réessayez dans quelques secondes."
        : `Le serveur a renvoyé une erreur (${response.status}).`;
  try {
    const body = await response.json();
    if (typeof body.detail === "string") detail = body.detail;
    else if (Array.isArray(body.detail)) {
      detail = body.detail.map((item: { msg?: string }) => item.msg ?? "Valeur invalide").join(" · ");
    } else if (typeof body.message === "string") detail = body.message;
  } catch {
    if (response.status === 500) {
      detail =
        "Coupure ou erreur interne du serveur (500). Consultez le Journal en direct de la synchronisation pour les détails.";
    }
  }
  return new ApiError(detail, response.status);
}

import { getAiTierHeadersForUrl } from "./ai-tier-store";
import { readOfflineMode } from "./offline-mode-store";

export async function api<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);
  if (init.body && !(init.body instanceof FormData)) headers.set("Content-Type", "application/json");
  if (readOfflineMode() && path !== "/system/offline-mode") {
    headers.set("X-Clair-Offline", "1");
  }
  const tierHeaders = getAiTierHeadersForUrl(`/api${path}`);
  if (tierHeaders["X-Clair-Ai-Tier"] && !headers.has("X-Clair-Ai-Tier")) {
    headers.set("X-Clair-Ai-Tier", tierHeaders["X-Clair-Ai-Tier"]);
  }
  if (tierHeaders["X-Clair-Ai-Model"] && !headers.has("X-Clair-Ai-Model")) {
    headers.set("X-Clair-Ai-Model", tierHeaders["X-Clair-Ai-Model"]);
  }
  if (tierHeaders["X-Clair-Ai-Effort"] && !headers.has("X-Clair-Ai-Effort")) {
    headers.set("X-Clair-Ai-Effort", tierHeaders["X-Clair-Ai-Effort"]);
  }
  const response = await fetch(`/api${path}`, { ...init, headers, cache: "no-store" });
  if (!response.ok) throw await responseError(response);
  if (response.status === 204) return undefined as T;
  return response.json() as Promise<T>;
}
