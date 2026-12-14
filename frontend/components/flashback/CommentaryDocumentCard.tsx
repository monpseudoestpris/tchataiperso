"use client";

import React, { useId, useState } from "react";
import { BarChart3, FileText, ImageIcon, Maximize2, Table2, X } from "lucide-react";
import type { CommentaryDocumentDto } from "@/lib/flashback/commentaryApi";
import { AccessibleDialog } from "./AccessibleDialog";
import { CommentaryChartSvg } from "./CommentaryChartSvg";
import { MathText, RichMarkdownMath } from "./RichMarkdownMath";

const MEDIA_BADGE: Record<CommentaryDocumentDto["doc_type"], { label: string; icon: React.ReactNode }> = {
  text: { label: "Texte", icon: <FileText size={13} strokeWidth={1.8} aria-hidden="true" /> },
  chart: { label: "Courbe / Graphique", icon: <BarChart3 size={13} strokeWidth={1.8} aria-hidden="true" /> },
  table: { label: "Tableau", icon: <Table2 size={13} strokeWidth={1.8} aria-hidden="true" /> },
  image: { label: "Iconographie", icon: <ImageIcon size={13} strokeWidth={1.8} aria-hidden="true" /> },
};

export function CommentaryDocumentCard({ doc }: { doc: CommentaryDocumentDto }) {
  const [zoomOpen, setZoomOpen] = useState(false);
  const [imgStatus, setImgStatus] = useState<"loading" | "loaded" | "error">("loading");
  const zoomTitleId = useId();
  const badge = MEDIA_BADGE[doc.doc_type] ?? MEDIA_BADGE.text;

  const numberedLines = doc.show_line_numbers
    ? doc.content_markdown.split("\n")
    : [];

  return (
    <article
      style={{
        display: "flex",
        flexDirection: "column",
        gap: "0.75rem",
        minWidth: 0,
      }}
    >
      <header style={{ display: "flex", flexDirection: "column", gap: "0.3rem" }}>
        <div style={{ display: "flex", alignItems: "center", gap: "0.45rem", flexWrap: "wrap" }}>
          <span
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: "0.3rem",
              padding: "0.2rem 0.55rem",
              borderRadius: "999px",
              fontSize: "0.75rem",
              fontWeight: 600,
              background: "var(--accent-soft-bg)",
              color: "var(--accent-primary)",
              border: "1px solid var(--border-subtle)",
            }}
          >
            {badge.icon}
            {badge.label}
          </span>
          {doc.source_credit && (
            <span style={{ fontSize: "0.78rem", color: "var(--ink-muted)" }}>
              {doc.source_credit}
            </span>
          )}
        </div>
        <h3 style={{ margin: 0, fontSize: "1.04rem", color: "var(--ink-primary)", lineHeight: 1.35 }}>
          {doc.title}
        </h3>
        {doc.subtitle && (
          <p style={{ margin: 0, fontSize: "0.85rem", color: "var(--ink-secondary)" }}>
            {doc.subtitle}
          </p>
        )}
      </header>

      {doc.doc_type === "text" && doc.show_line_numbers && (
        <div
          style={{
            borderRadius: "12px",
            border: "1px solid var(--border-subtle)",
            background: "var(--bg-elevated)",
            padding: "0.85rem 1rem",
            display: "flex",
            flexDirection: "column",
            gap: "0.28rem",
            lineHeight: 1.6,
          }}
        >
          {numberedLines.map((line, idx) => (
            <div
              key={`${doc.doc_id}-ln-${idx}`}
              style={{
                display: "grid",
                gridTemplateColumns: "2.2rem minmax(0, 1fr)",
                gap: "0.65rem",
                alignItems: "baseline",
              }}
            >
              <span
                style={{
                  fontSize: "0.76rem",
                  color: "var(--ink-muted)",
                  textAlign: "right",
                  userSelect: "none",
                  fontVariantNumeric: "tabular-nums",
                }}
              >
                {line.trim() ? idx + 1 : ""}
              </span>
              <span style={{ minWidth: 0, overflowWrap: "anywhere" }}>
                {line.trim() ? <MathText text={line} /> : "\u00A0"}
              </span>
            </div>
          ))}
        </div>
      )}

      {doc.doc_type === "text" && !doc.show_line_numbers && (
        <div
          style={{
            borderRadius: "12px",
            border: "1px solid var(--border-subtle)",
            background: "var(--bg-elevated)",
            padding: "0.9rem 1.05rem",
            lineHeight: 1.65,
          }}
        >
          <RichMarkdownMath markdown={doc.content_markdown} />
        </div>
      )}

      {doc.doc_type === "chart" && doc.chart_spec && (
        <CommentaryChartSvg spec={doc.chart_spec} />
      )}

      {doc.doc_type === "table" && doc.table_data && (
        <div
          style={{
            overflowX: "auto",
            borderRadius: "12px",
            border: "1px solid var(--border-subtle)",
            background: "var(--bg-elevated)",
          }}
        >
          <table style={{ width: "100%", borderCollapse: "collapse", fontSize: "0.88rem" }}>
            <thead>
              <tr style={{ background: "var(--bg-panel)", textAlign: "left" }}>
                {doc.table_data.headers.map((header, idx) => (
                  <th
                    key={`th-${idx}`}
                    style={{
                      padding: "0.55rem 0.75rem",
                      borderBottom: "1px solid var(--border-strong)",
                      color: "var(--ink-primary)",
                      fontWeight: 600,
                    }}
                  >
                    <MathText text={header} />
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {doc.table_data.rows.map((row, rIdx) => (
                <tr key={`tr-${rIdx}`}>
                  {row.map((cell, cIdx) => (
                    <td
                      key={`td-${rIdx}-${cIdx}`}
                      style={{
                        padding: "0.5rem 0.75rem",
                        borderBottom: "1px solid var(--border-subtle)",
                        color: "var(--ink-secondary)",
                        fontVariantNumeric: "tabular-nums",
                      }}
                    >
                      <MathText text={cell} />
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {doc.doc_type === "image" && (
        <div
          style={{
            display: "flex",
            flexDirection: "column",
            gap: "0.55rem",
            borderRadius: "12px",
            border: "1px solid var(--border-subtle)",
            background: "var(--bg-elevated)",
            padding: "0.75rem",
          }}
        >
          {doc.image_url && imgStatus !== "error" ? (
            <>
              <div style={{ position: "relative" }}>
                <img
                  src={doc.image_url}
                  alt={doc.image_alt || doc.title}
                  onLoad={() => setImgStatus("loaded")}
                  onError={() => setImgStatus("error")}
                  style={{
                    width: "100%",
                    maxHeight: "360px",
                    objectFit: "contain",
                    borderRadius: "8px",
                    display: "block",
                    background: "var(--bg-canvas)",
                  }}
                />
                <button
                  type="button"
                  onClick={() => setZoomOpen(true)}
                  aria-label="Agrandir le document visuel"
                  style={{
                    position: "absolute",
                    right: "0.5rem",
                    bottom: "0.5rem",
                    display: "inline-flex",
                    alignItems: "center",
                    gap: "0.3rem",
                    border: "1px solid var(--border-strong)",
                    background: "var(--bg-panel-glass)",
                    color: "var(--ink-primary)",
                    borderRadius: "8px",
                    padding: "0.32rem 0.6rem",
                    fontSize: "0.78rem",
                    cursor: "pointer",
                  }}
                >
                  <Maximize2 size={13} strokeWidth={1.8} aria-hidden="true" />
                  Agrandir
                </button>
              </div>
              {doc.image_alt && (
                <p style={{ margin: 0, fontSize: "0.82rem", color: "var(--ink-secondary)" }}>
                  {doc.image_alt}
                </p>
              )}
            </>
          ) : (
            <div style={{ padding: "0.75rem", color: "var(--ink-secondary)", fontSize: "0.88rem" }}>
              <p style={{ margin: "0 0 0.35rem" }}>
                {doc.image_error || "Visuel descriptif non disponible hors connexion."}
              </p>
              {doc.image_alt && (
                <p style={{ margin: 0, color: "var(--ink-primary)" }}>
                  <strong>Description du document :</strong> {doc.image_alt}
                </p>
              )}
            </div>
          )}

          {doc.content_markdown && (
            <div style={{ fontSize: "0.88rem", color: "var(--ink-secondary)" }}>
              <RichMarkdownMath markdown={doc.content_markdown} />
            </div>
          )}
        </div>
      )}

      {zoomOpen && doc.image_url && (
        <AccessibleDialog labelledBy={zoomTitleId} onClose={() => setZoomOpen(false)}>
          <div
            style={{
              background: "var(--bg-panel)",
              border: "1px solid var(--border-strong)",
              borderRadius: "16px",
              padding: "1rem",
              maxWidth: "min(92vw, 960px)",
              maxHeight: "88dvh",
              display: "flex",
              flexDirection: "column",
              gap: "0.75rem",
              overflow: "auto",
            }}
          >
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "0.75rem" }}>
              <h2 id={zoomTitleId} style={{ margin: 0, fontSize: "1rem", color: "var(--ink-primary)" }}>
                {doc.title}
              </h2>
              <button
                type="button"
                onClick={() => setZoomOpen(false)}
                aria-label="Fermer l'agrandissement"
                style={{
                  border: "1px solid var(--border-subtle)",
                  background: "var(--bg-elevated)",
                  color: "var(--ink-primary)",
                  borderRadius: "8px",
                  padding: "0.35rem 0.55rem",
                  cursor: "pointer",
                  display: "inline-flex",
                  alignItems: "center",
                }}
              >
                <X size={16} />
              </button>
            </div>
            <img
              src={doc.image_url}
              alt={doc.image_alt || doc.title}
              style={{ width: "100%", maxHeight: "74dvh", objectFit: "contain", borderRadius: "10px" }}
            />
          </div>
        </AccessibleDialog>
      )}
    </article>
  );
}
