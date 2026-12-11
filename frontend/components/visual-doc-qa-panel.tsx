"use client";

import { useCallback, useEffect, useState } from "react";
import { ChevronDown, ChevronUp, LoaderCircle, MessageSquareText, Pin, Search, Trash2 } from "lucide-react";
import {
  deleteVisualDocQa,
  errorMessage,
  listVisualDocQas,
  updateVisualDocQa,
  type VisualDocQAItem,
} from "@/lib/api";

type VisualDocQaPanelProps = {
  docId: string;
  onError?: (message: string) => void;
};

export function VisualDocQaPanel({ docId, onError }: VisualDocQaPanelProps) {
  const [items, setItems] = useState<VisualDocQAItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const load = useCallback(
    async (query?: string) => {
      setLoading(true);
      try {
        const rows = await listVisualDocQas(docId, query);
        setItems(rows);
      } catch (err) {
        onError?.(errorMessage(err));
      } finally {
        setLoading(false);
      }
    },
    [docId, onError],
  );

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void load(search);
    }, search.trim() ? 220 : 0);
    return () => window.clearTimeout(timer);
  }, [load, search]);

  async function handleTogglePin(item: VisualDocQAItem) {
    setBusyId(item.id);
    try {
      const updated = await updateVisualDocQa(docId, item.id, { is_pinned: !item.is_pinned });
      setItems((prev) =>
        prev
          .map((row) => (row.id === updated.id ? updated : row))
          .sort((a, b) => Number(b.is_pinned) - Number(a.is_pinned)),
      );
    } catch (err) {
      onError?.(errorMessage(err));
    } finally {
      setBusyId(null);
    }
  }

  async function handleDelete(item: VisualDocQAItem) {
    setBusyId(item.id);
    try {
      await deleteVisualDocQa(docId, item.id);
      setItems((prev) => prev.filter((row) => row.id !== item.id));
    } catch (err) {
      onError?.(errorMessage(err));
    } finally {
      setBusyId(null);
    }
  }

  return (
    <section
      aria-label="Questions et réponses enregistrées sur ce document"
      style={{
        display: "flex",
        flexDirection: "column",
        gap: 10,
        padding: "12px 14px",
        borderRadius: "var(--radius-md, 12px)",
        border: "1px solid var(--border-subtle)",
        background: "var(--bg-surface)",
      }}
    >
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, flexWrap: "wrap" }}>
        <strong style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: 13, color: "var(--ink-primary)" }}>
          <MessageSquareText size={14} />
          <span>Questions / Réponses enregistrées ({items.length})</span>
        </strong>
        <div style={{ display: "inline-flex", alignItems: "center", gap: 6, minWidth: 200 }}>
          <Search size={13} style={{ color: "var(--ink-muted)" }} />
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Rechercher une question proche…"
            style={{
              flex: 1,
              minHeight: 30,
              padding: "4px 9px",
              borderRadius: "var(--radius-sm, 8px)",
              border: "1px solid var(--border-subtle)",
              background: "var(--bg-subtle)",
              color: "var(--ink-primary)",
              fontSize: 12,
            }}
          />
        </div>
      </div>

      {loading ? (
        <div style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: 12, color: "var(--ink-muted)" }}>
          <LoaderCircle size={13} className="spin" />
          <span>Chargement de la mémoire Q&amp;R…</span>
        </div>
      ) : items.length === 0 ? (
        <p style={{ margin: 0, fontSize: 12, color: "var(--ink-muted)" }}>
          {search.trim()
            ? "Aucune question proche trouvée sur ce document."
            : "Aucune question enregistrée pour l'instant. Chaque question posée dans le tchat ou en vocal sur ce document sera sauvegardée automatiquement ici."}
        </p>
      ) : (
        <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
          {items.map((item) => {
            const isOpen = expandedId === item.id;
            const isBusy = busyId === item.id;
            return (
              <article
                key={item.id}
                style={{
                  display: "flex",
                  flexDirection: "column",
                  gap: 6,
                  padding: "9px 11px",
                  borderRadius: "var(--radius-sm, 8px)",
                  border: "1px solid var(--border-subtle)",
                  background: "var(--bg-subtle)",
                }}
              >
                <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: 8 }}>
                  <button
                    type="button"
                    onClick={() => setExpandedId(isOpen ? null : item.id)}
                    style={{
                      flex: 1,
                      display: "flex",
                      alignItems: "center",
                      gap: 6,
                      padding: 0,
                      border: "none",
                      background: "transparent",
                      color: "var(--ink-primary)",
                      fontSize: 12.5,
                      fontWeight: 600,
                      textAlign: "left",
                      cursor: "pointer",
                    }}
                  >
                    {isOpen ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
                    <span>{item.question}</span>
                  </button>
                  <div style={{ display: "inline-flex", alignItems: "center", gap: 4, flexShrink: 0 }}>
                    {item.hit_count > 1 && (
                      <span
                        style={{
                          padding: "1px 6px",
                          borderRadius: 999,
                          background: "var(--accent-soft)",
                          color: "var(--accent-ink)",
                          fontSize: 10.5,
                          fontWeight: 600,
                          fontVariantNumeric: "tabular-nums",
                        }}
                        title="Nombre d'utilisations"
                      >
                        ×{item.hit_count}
                      </span>
                    )}
                    <button
                      type="button"
                      onClick={() => void handleTogglePin(item)}
                      disabled={isBusy}
                      title={item.is_pinned ? "Désépingler" : "Épingler en haut"}
                      aria-label={item.is_pinned ? "Désépingler la Q&R" : "Épingler la Q&R"}
                      style={{
                        display: "inline-flex",
                        alignItems: "center",
                        padding: "3px 6px",
                        borderRadius: 6,
                        border: "1px solid var(--border-subtle)",
                        background: item.is_pinned ? "var(--accent-soft)" : "var(--bg-surface)",
                        color: item.is_pinned ? "var(--accent-ink)" : "var(--ink-muted)",
                        cursor: "pointer",
                      }}
                    >
                      <Pin size={11} />
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleDelete(item)}
                      disabled={isBusy}
                      title="Supprimer cette Q&R"
                      aria-label="Supprimer cette Q&R"
                      style={{
                        display: "inline-flex",
                        alignItems: "center",
                        padding: "3px 6px",
                        borderRadius: 6,
                        border: "1px solid var(--border-subtle)",
                        background: "var(--bg-surface)",
                        color: "var(--ink-muted)",
                        cursor: "pointer",
                      }}
                    >
                      <Trash2 size={11} />
                    </button>
                  </div>
                </div>
                {isOpen && (
                  <div
                    style={{
                      paddingTop: 6,
                      borderTop: "1px solid var(--border-subtle)",
                      fontSize: 12.5,
                      lineHeight: 1.55,
                      color: "var(--ink-secondary)",
                      whiteSpace: "pre-wrap",
                    }}
                  >
                    {item.answer}
                  </div>
                )}
              </article>
            );
          })}
        </div>
      )}
    </section>
  );
}
