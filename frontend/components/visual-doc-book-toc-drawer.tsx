"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { BookOpen, ListTree, Search, X } from "lucide-react";
import type { VisualDocPage, VisualDocTocEntry } from "@/lib/api";
import { buildBookTocEntries, searchBookPages } from "@/lib/visual-doc-book-nav";

export interface VisualDocBookTocDrawerProps {
  isOpen: boolean;
  onClose: () => void;
  pages: VisualDocPage[];
  tocIndex?: VisualDocTocEntry[];
  currentPage: number;
  onJumpToPage: (pageNumber: number) => void;
}

export function VisualDocBookTocDrawer({
  isOpen,
  onClose,
  pages,
  tocIndex,
  currentPage,
  onJumpToPage,
}: VisualDocBookTocDrawerProps) {
  const [searchQuery, setSearchQuery] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!isOpen) return;
    const timer = window.setTimeout(() => {
      inputRef.current?.focus();
    }, 30);
    return () => window.clearTimeout(timer);
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) return;
    function onKeyDown(ev: KeyboardEvent) {
      if (ev.code === "Escape") {
        ev.preventDefault();
        ev.stopPropagation();
        onClose();
      }
    }
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [isOpen, onClose]);

  const tocEntries = useMemo(
    () => buildBookTocEntries(pages, tocIndex),
    [pages, tocIndex],
  );

  const trimmedQuery = searchQuery.trim();
  const searchHits = useMemo(
    () => (trimmedQuery.length >= 2 ? searchBookPages(pages, trimmedQuery, 60) : []),
    [pages, trimmedQuery],
  );

  const activeTocPage = useMemo(() => {
    let best = -1;
    for (const entry of tocEntries) {
      if (entry.page <= currentPage) best = entry.page;
      else break;
    }
    return best;
  }, [tocEntries, currentPage]);

  if (!isOpen) return null;

  return (
    <aside
      role="dialog"
      aria-label="Sommaire et recherche dans le livre"
      style={{
        position: "absolute",
        top: 12,
        left: 12,
        bottom: 12,
        width: "min(360px, calc(100% - 24px))",
        zIndex: 30,
        display: "flex",
        flexDirection: "column",
        borderRadius: 12,
        border: "1px solid rgba(148, 163, 184, 0.35)",
        background: "rgba(15, 23, 42, 0.96)",
        color: "#f1f5f9",
        boxShadow: "0 18px 48px rgba(0, 0, 0, 0.48)",
        overflow: "hidden",
      }}
      onClick={(e) => e.stopPropagation()}
    >
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 8,
          padding: "10px 12px",
          borderBottom: "1px solid rgba(148, 163, 184, 0.2)",
        }}
      >
        <div style={{ display: "inline-flex", alignItems: "center", gap: 7, fontSize: 13, fontWeight: 700 }}>
          <ListTree size={15} />
          <span>Sommaire &amp; Recherche</span>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Fermer le sommaire"
          style={{
            display: "inline-flex",
            alignItems: "center",
            justifyContent: "center",
            width: 28,
            height: 28,
            borderRadius: 8,
            border: "1px solid rgba(148, 163, 184, 0.25)",
            background: "rgba(255, 255, 255, 0.06)",
            color: "#e2e8f0",
            cursor: "pointer",
          }}
        >
          <X size={14} />
        </button>
      </div>

      <div style={{ padding: "10px 12px", borderBottom: "1px solid rgba(148, 163, 184, 0.16)" }}>
        <div
          style={{
            display: "flex",
            alignItems: "center",
            gap: 8,
            padding: "6px 10px",
            borderRadius: 8,
            border: "1px solid rgba(148, 163, 184, 0.3)",
            background: "rgba(2, 6, 23, 0.65)",
          }}
        >
          <Search size={14} style={{ opacity: 0.7, flexShrink: 0 }} />
          <input
            ref={inputRef}
            type="search"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Rechercher règle, compétence, tableau…"
            aria-label="Rechercher dans tout le livre"
            style={{
              flex: 1,
              minWidth: 0,
              border: "none",
              outline: "none",
              background: "transparent",
              color: "#f8fafc",
              fontSize: 13,
            }}
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => setSearchQuery("")}
              aria-label="Effacer la recherche"
              style={{
                border: "none",
                background: "transparent",
                color: "#94a3b8",
                cursor: "pointer",
                padding: 2,
              }}
            >
              <X size={13} />
            </button>
          )}
        </div>
      </div>

      <div style={{ flex: 1, overflowY: "auto", padding: 10, display: "flex", flexDirection: "column", gap: 6 }}>
        {trimmedQuery.length >= 2 ? (
          searchHits.length === 0 ? (
            <p style={{ margin: "16px 8px", fontSize: 12.5, color: "#94a3b8", textAlign: "center" }}>
              Aucune occurrence trouvée pour « {trimmedQuery} » sur les {pages.length} pages.
            </p>
          ) : (
            <>
              <div style={{ fontSize: 11.5, color: "#94a3b8", padding: "0 4px 4px", fontVariantNumeric: "tabular-nums" }}>
                {searchHits.length} page{searchHits.length > 1 ? "s" : ""} correspondante{searchHits.length > 1 ? "s" : ""}
              </div>
              {searchHits.map((hit) => (
                <button
                  key={hit.page}
                  type="button"
                  onClick={() => onJumpToPage(hit.page)}
                  style={{
                    textAlign: "left",
                    padding: "8px 10px",
                    borderRadius: 9,
                    border: "1px solid rgba(148, 163, 184, 0.22)",
                    background: hit.page === currentPage ? "rgba(245, 158, 11, 0.16)" : "rgba(255, 255, 255, 0.04)",
                    color: "#f1f5f9",
                    cursor: "pointer",
                    display: "flex",
                    flexDirection: "column",
                    gap: 4,
                  }}
                >
                  <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
                    <strong style={{ fontSize: 12.5, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                      {hit.title}
                    </strong>
                    <span
                      style={{
                        fontSize: 11,
                        fontWeight: 700,
                        fontVariantNumeric: "tabular-nums",
                        padding: "1px 7px",
                        borderRadius: 999,
                        background: "rgba(245, 158, 11, 0.22)",
                        color: "#fcd34d",
                        flexShrink: 0,
                      }}
                    >
                      p. {hit.page} ({hit.matchCount}×)
                    </span>
                  </div>
                  <span style={{ fontSize: 11.5, color: "#cbd5e1", lineHeight: 1.4 }}>{hit.snippet}</span>
                </button>
              ))}
            </>
          )
        ) : tocEntries.length === 0 ? (
          <div style={{ margin: "20px 8px", textAlign: "center", color: "#94a3b8", fontSize: 12.5 }}>
            <BookOpen size={20} style={{ margin: "0 auto 8px", opacity: 0.7 }} />
            <p style={{ margin: 0 }}>
              Aucun titre structuré détecté. Utilisez la recherche ci-dessus ou le champ « Aller à p. » en bas de la liseuse.
            </p>
          </div>
        ) : (
          tocEntries.map((entry) => {
            const isActive = entry.page === activeTocPage;
            return (
              <button
                key={`${entry.page}-${entry.title}`}
                type="button"
                onClick={() => onJumpToPage(entry.page)}
                style={{
                  textAlign: "left",
                  padding: "7px 10px",
                  borderRadius: 9,
                  border: isActive
                    ? "1px solid rgba(251, 191, 36, 0.75)"
                    : "1px solid rgba(148, 163, 184, 0.16)",
                  background: isActive ? "rgba(245, 158, 11, 0.16)" : "rgba(255, 255, 255, 0.03)",
                  color: "#f1f5f9",
                  cursor: "pointer",
                  display: "flex",
                  flexDirection: "column",
                  gap: 3,
                }}
              >
                <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
                  <span style={{ fontSize: 12.5, fontWeight: isActive ? 700 : 500, lineHeight: 1.35 }}>
                    {entry.title}
                  </span>
                  <span
                    style={{
                      fontSize: 11,
                      fontWeight: 700,
                      fontVariantNumeric: "tabular-nums",
                      color: isActive ? "#fcd34d" : "#94a3b8",
                      flexShrink: 0,
                    }}
                  >
                    p. {entry.page}
                  </span>
                </div>
                {(entry.tables.length > 0 || entry.figureCount > 0) && (
                  <span style={{ fontSize: 11, color: "#94a3b8" }}>
                    {entry.tables[0] ? entry.tables[0] : ""}
                    {entry.tables[0] && entry.figureCount > 0 ? " · " : ""}
                    {entry.figureCount > 0 ? `${entry.figureCount} schéma${entry.figureCount > 1 ? "s" : ""}` : ""}
                  </span>
                )}
              </button>
            );
          })
        )}
      </div>
    </aside>
  );
}
