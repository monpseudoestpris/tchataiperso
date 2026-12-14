import type { SourceStatusDto } from "./backgroundJobsStore";

export interface ImportProgressDisplay {
  percent: number;
  stageIndex: 0 | 1 | 2 | 3;
  headline: string;
  stepMessage: string;
  isFailed: boolean;
  isIndeterminate: boolean;
}

export const IMPORT_STAGE_LABELS: readonly [string, string, string, string] = [
  "1. Envoi",
  "2. Extraction",
  "3. Analyse",
  "4. Page HTML",
];

function defaultPercentForStatus(status: SourceStatusDto["ingestion_status"] | undefined): number {
  switch (status) {
    case "queued":
      return 12;
    case "teaser_ready":
      return 25;
    case "processing":
      return 45;
    case "completed":
      return 100;
    case "failed":
      return 0;
    default:
      return 10;
  }
}

function defaultMessageForStatus(status: SourceStatusDto["ingestion_status"] | undefined): string {
  switch (status) {
    case "queued":
      return "Fichier archivé dans le coffre SHA-256 · file d'attente...";
    case "teaser_ready":
      return "Aperçu prêt · extraction OCR / lecture du document...";
    case "processing":
      return "Extraction et structuration pédagogique en cours...";
    case "completed":
      return "Cours prêt et indexé !";
    case "failed":
      return "L'import a échoué (fichier intact dans le coffre).";
    default:
      return "Démarrage du traitement...";
  }
}

export function deriveImportProgressDisplay({
  uploading = false,
  liveStatus,
}: {
  uploading?: boolean;
  liveStatus: SourceStatusDto | null;
}): ImportProgressDisplay {
  if (uploading && !liveStatus) {
    return {
      percent: 8,
      stageIndex: 0,
      headline: "Envoi sécurisé des documents...",
      stepMessage: "Archivage dans le coffre SHA-256 avant extraction...",
      isFailed: false,
      isIndeterminate: true,
    };
  }

  const isFailed = liveStatus?.ingestion_status === "failed";
  const rawPct = liveStatus?.job?.progress_pct;
  const percent =
    typeof rawPct === "number" && Number.isFinite(rawPct)
      ? Math.max(0, Math.min(100, Math.round(rawPct)))
      : defaultPercentForStatus(liveStatus?.ingestion_status);

  let stageIndex: 0 | 1 | 2 | 3 = 0;
  if (percent >= 85) {
    stageIndex = 3;
  } else if (percent >= 62) {
    stageIndex = 2;
  } else if (percent >= 25) {
    stageIndex = 1;
  }

  const headline = isFailed
    ? "L'extraction n'a pas pu aboutir (fichiers préservés dans le coffre SHA-256)"
    : (liveStatus?.import_teaser?.headline ?? "Import et mise en forme du cours en cours...");

  const jobMsg = liveStatus?.job?.progress_message?.trim() ?? "";
  const stepMessage = isFailed
    ? (liveStatus?.job?.last_error?.trim() || "Erreur lors du traitement du document.")
    : (jobMsg || defaultMessageForStatus(liveStatus?.ingestion_status));

  return {
    percent,
    stageIndex,
    headline,
    stepMessage,
    isFailed,
    isIndeterminate: uploading,
  };
}
