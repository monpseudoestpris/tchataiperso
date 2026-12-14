"use client";

import { AlertTriangle, CheckCircle2, LoaderCircle, PauseCircle, Play } from "lucide-react";
import type { VisualDocSummary } from "@/lib/api";

export const ACTIVE_INGEST_STATUSES = new Set<string>([
  "queued",
  "rendering",
  "ocr",
  "vision",
  "translating",
]);

const STAGE_ORDER: Array<{ id: string; label: string }> = [
  { id: "rendering", label: "Planches WebP" },
  { id: "ocr", label: "Mistral OCR" },
  { id: "vision", label: "Vision Schémas" },
  { id: "translating", label: "Traduction" },
];

export interface VisualDocIngestProgressProps {
  doc: Pick<
    VisualDocSummary,
    "id" | "ingest_status" | "ingest_stage" | "ingest_done" | "ingest_total" | "ingest_error"
  >;
  resuming?: boolean;
  onResume?: (docId: string) => Promise<void> | void;
  compact?: boolean;
}

export function isVisualDocIngestActive(status?: string): boolean {
  return Boolean(status && ACTIVE_INGEST_STATUSES.has(status));
}

export function VisualDocIngestProgress({
  doc,
  resuming = false,
  onResume,
  compact = false,
}: VisualDocIngestProgressProps) {
  const status = doc.ingest_status || "ready";
  if (status === "ready") return null;

  const isActive = ACTIVE_INGEST_STATUSES.has(status);
  const isResumable = status === "paused" || status === "failed";
  const done = Math.max(0, Number(doc.ingest_done || 0));
  const total = Math.max(0, Number(doc.ingest_total || 0));
  const pct = total > 0 ? Math.min(100, Math.round((done / total) * 100)) : 0;

  if (compact) {
    return (
      <div
        role="status"
        style={{
          display: "flex",
          flexDirection: "column",
          gap: 6,
          padding: "8px 10px",
          borderRadius: 10,
          border: "1px solid var(--border, rgba(148, 163, 184, 0.28))",
          background: isResumable
            ? "rgba(245, 158, 11, 0.1)"
            : "rgba(59, 130, 246, 0.08)",
          fontSize: 12,
        }}
        onClick={(e) => e.stopPropagation()}
      >
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
          <span style={{ display: "inline-flex", alignItems: "center", gap: 6, fontWeight: 600 }}>
            {isActive ? (
              <LoaderCircle size={13} className="spin" />
            ) : status === "paused" ? (
              <PauseCircle size={13} />
            ) : (
              <AlertTriangle size={13} />
            )}
            <span>
              {doc.ingest_stage ||
                (status === "paused" ? "En pause" : status === "failed" ? "Interrompu" : "En file…")}
            </span>
          </span>
          {total > 0 && (
            <span style={{ fontVariantNumeric: "tabular-nums", opacity: 0.85 }}>
              {done}/{total} ({pct}%)
            </span>
          )}
        </div>
        {isActive && total > 0 && (
          <div
            style={{
              height: 5,
              borderRadius: 999,
              overflow: "hidden",
              background: "rgba(148, 163, 184, 0.25)",
            }}
          >
            <div
              style={{
                width: `${pct}%`,
                height: "100%",
                background: "var(--accent, #3b82f6)",
                transition: "width 250ms ease-out",
              }}
            />
          </div>
        )}
        {isResumable && onResume && (
          <button
            type="button"
            disabled={resuming}
            onClick={(e) => {
              e.stopPropagation();
              void onResume(doc.id);
            }}
            style={{
              display: "inline-flex",
              alignItems: "center",
              justifyContent: "center",
              gap: 6,
              padding: "6px 10px",
              borderRadius: 8,
              border: "1px solid var(--accent, #3b82f6)",
              background: "var(--accent, #3b82f6)",
              color: "#fff",
              fontWeight: 600,
              fontSize: 12,
              cursor: resuming ? "wait" : "pointer",
            }}
          >
            {resuming ? <LoaderCircle size={12} className="spin" /> : <Play size={12} />}
            <span>{resuming ? "Reprise…" : "Reprendre l'ingestion"}</span>
          </button>
        )}
      </div>
    );
  }

  const activeStageIdx = STAGE_ORDER.findIndex((s) => s.id === status);

  return (
    <section
      role="status"
      aria-live="polite"
      style={{
        display: "flex",
        flexDirection: "column",
        gap: 12,
        padding: "14px 16px",
        marginBottom: 14,
        borderRadius: 12,
        border: "1px solid var(--border, rgba(148, 163, 184, 0.28))",
        background: isResumable
          ? "rgba(245, 158, 11, 0.09)"
          : "rgba(59, 130, 246, 0.08)",
      }}
    >
      <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", gap: 10 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
          {isActive ? (
            <LoaderCircle size={18} className="spin" />
          ) : status === "paused" ? (
            <PauseCircle size={18} />
          ) : (
            <AlertTriangle size={18} />
          )}
          <div>
            <strong style={{ display: "block", fontSize: 14 }}>
              {isActive
                ? doc.ingest_stage || "Ingestion grand format en cours…"
                : status === "paused"
                  ? "Ingestion mise en pause"
                  : "Ingestion interrompue"}
            </strong>
            <small style={{ opacity: 0.85, fontSize: 12 }}>
              {isActive
                ? "Vous pouvez naviguer librement : chaque lot OCR et schéma validé est enregistré automatiquement sur disque."
                : "Les lots déjà traités sont sauvegardés sur disque ; la reprise repartira exactement du dernier checkpoint."}
            </small>
          </div>
        </div>

        <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
          {total > 0 && (
            <span style={{ fontSize: 13, fontWeight: 700, fontVariantNumeric: "tabular-nums" }}>
              {done} / {total} ({pct} %)
            </span>
          )}
          {isResumable && onResume && (
            <button
              type="button"
              disabled={resuming}
              onClick={() => void onResume(doc.id)}
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: 6,
                padding: "8px 14px",
                borderRadius: 9,
                border: "none",
                background: "var(--accent, #3b82f6)",
                color: "#fff",
                fontWeight: 600,
                fontSize: 13,
                cursor: resuming ? "wait" : "pointer",
              }}
            >
              {resuming ? <LoaderCircle size={14} className="spin" /> : <Play size={14} />}
              <span>{resuming ? "Reprise en cours…" : "Reprendre l'ingestion"}</span>
            </button>
          )}
        </div>
      </div>

      {total > 0 && (
        <div
          style={{
            height: 7,
            borderRadius: 999,
            overflow: "hidden",
            background: "rgba(148, 163, 184, 0.25)",
          }}
        >
          <div
            style={{
              width: `${pct}%`,
              height: "100%",
              background: isResumable ? "#f59e0b" : "var(--accent, #3b82f6)",
              transition: "width 250ms ease-out",
            }}
          />
        </div>
      )}

      <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
        {STAGE_ORDER.map((step, idx) => {
          const completed = activeStageIdx > idx;
          const current = activeStageIdx === idx;
          return (
            <span
              key={step.id}
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: 5,
                padding: "3px 9px",
                borderRadius: 999,
                fontSize: 11,
                fontWeight: current ? 700 : 500,
                border: "1px solid var(--border, rgba(148, 163, 184, 0.28))",
                opacity: completed || current ? 1 : 0.55,
              }}
            >
              {completed ? <CheckCircle2 size={11} /> : current ? <LoaderCircle size={11} className="spin" /> : null}
              <span>{step.label}</span>
            </span>
          );
        })}
      </div>

      {doc.ingest_error && (
        <p style={{ margin: 0, fontSize: 12, opacity: 0.9 }}>
          Détail : {doc.ingest_error}
        </p>
      )}
    </section>
  );
}
