"use client";

import { Search } from "lucide-react";
import { useMemo, useState } from "react";

import {
  getAllUnifiedFinanceGlossaryItems,
  searchUnifiedFinanceGlossary,
} from "@/lib/finance-glossary";

export function FinanceHelpGlossaryPanel({ initialQuery = "" }: { initialQuery?: string } = {}) {
  const [query, setQuery] = useState(initialQuery);
  const [prevInitialQuery, setPrevInitialQuery] = useState(initialQuery);
  if (initialQuery !== prevInitialQuery) {
    setPrevInitialQuery(initialQuery);
    setQuery(initialQuery);
  }
  const [category, setCategory] = useState("all");

  const categories = useMemo(() => {
    const set = new Set<string>();
    for (const it of getAllUnifiedFinanceGlossaryItems()) {
      set.add(it.category);
    }
    return ["all", ...Array.from(set).sort((a, b) => a.localeCompare(b, "fr"))];
  }, []);

  const results = useMemo(() => searchUnifiedFinanceGlossary(query, category), [query, category]);

  return (
    <div style={{ padding: "18px 22px", overflowY: "auto", display: "flex", flexDirection: "column", gap: 14 }}>
      <div style={{ display: "flex", flexWrap: "wrap", gap: 10, alignItems: "center" }}>
        <div
          style={{
            display: "flex",
            alignItems: "center",
            gap: 8,
            flex: "1 1 260px",
            padding: "7px 12px",
            borderRadius: 8,
            border: "1px solid var(--border-subtle, var(--border))",
            background: "var(--bg-subtle, var(--muted))",
          }}
        >
          <Search size={15} />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Rechercher un ratio, score, indicateur (ex. ROCE, HRP, Ichimoku, GBX, PIT, Beneish)…"
            aria-label="Rechercher dans le glossaire Finance"
            style={{
              border: "none",
              background: "transparent",
              outline: "none",
              width: "100%",
              color: "inherit",
              fontSize: "0.88rem",
            }}
          />
        </div>
        <select
          value={category}
          onChange={(e) => setCategory(e.target.value)}
          aria-label="Filtrer par catégorie"
          style={{
            padding: "7px 10px",
            borderRadius: 8,
            border: "1px solid var(--border-subtle, var(--border))",
            background: "var(--bg-subtle, var(--muted))",
            color: "inherit",
            fontSize: "0.84rem",
          }}
        >
          {categories.map((cat) => (
            <option key={cat} value={cat}>
              {cat === "all" ? "Toutes les catégories" : cat}
            </option>
          ))}
        </select>
        <span style={{ fontSize: "0.8rem", color: "var(--ink-muted, var(--muted-foreground))", fontVariantNumeric: "tabular-nums" }}>
          {results.length} notion(s)
        </span>
      </div>

      {results.length === 0 ? (
        <div style={{ padding: 24, textAlign: "center", fontSize: "0.88rem", color: "var(--ink-muted, var(--muted-foreground))" }}>
          Aucune notion ne correspond à « {query} ». Essayez un autre terme (ex. DCF, Sharpe, Piotroski, FFO).
        </div>
      ) : (
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(300px, 1fr))", gap: 12 }}>
          {results.slice(0, 120).map((item) => (
            <article
              key={item.id}
              style={{
                padding: 13,
                borderRadius: 10,
                background: "var(--bg-surface, var(--card))",
                border: "1px solid var(--border-subtle, var(--border))",
                display: "flex",
                flexDirection: "column",
                gap: 6,
              }}
            >
              <div style={{ display: "flex", justifyContent: "space-between", gap: 8, alignItems: "baseline" }}>
                <strong style={{ fontSize: "0.9rem" }}>{item.title}</strong>
                <span style={{ fontSize: "0.72rem", color: "var(--ink-muted, var(--muted-foreground))", whiteSpace: "nowrap" }}>
                  {item.category}
                </span>
              </div>
              <p style={{ margin: 0, fontSize: "0.82rem", lineHeight: 1.45 }}>{item.summary}</p>
              {item.formula && (
                <code style={{ fontSize: "0.76rem", padding: "3px 6px", borderRadius: 6, background: "var(--bg-subtle, var(--muted))" }}>
                  {item.formula}
                </code>
              )}
              {item.interpretation && (
                <p style={{ margin: 0, fontSize: "0.78rem", color: "var(--ink-secondary, var(--foreground))" }}>
                  <strong>Lecture :</strong> {item.interpretation}
                </p>
              )}
              {item.pitfalls && (
                <p style={{ margin: 0, fontSize: "0.78rem", color: "var(--warning, #d97706)" }}>
                  <strong>Piège :</strong> {item.pitfalls}
                </p>
              )}
            </article>
          ))}
        </div>
      )}
    </div>
  );
}
