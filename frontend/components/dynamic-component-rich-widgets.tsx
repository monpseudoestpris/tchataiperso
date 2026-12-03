"use client";

import {
  CheckSquare,
  Plus,
  Square,
  X,
} from "lucide-react";
import { useMemo, useState } from "react";
import {
  extractOptionDefaultWeight,
  sanitizeComponentOptionLabel,
} from "@/lib/dynamic-components";
import type {
  ChecklistItemOutput,
  ComparisonOutputData,
  Flashcard,
  FlashcardBrickOutput,
  KanbanColumnOutput,
  TimelineStepOutput,
} from "@/lib/api";
import { LearnFlashcards } from "./learn-flashcards";
import styles from "./dynamic-component-renderer.module.css";

export { MapBrickWidget, MindMapBrickWidget } from "./dynamic-component-geo-mindmap";

export function ChecklistBrickWidget({
  title,
  items,
}: {
  title: string;
  items: ChecklistItemOutput[];
}) {
  const [checkedMap, setCheckedMap] = useState<Record<number, boolean>>(() => {
    const init: Record<number, boolean> = {};
    items.forEach((it, idx) => {
      init[idx] = Boolean(it.checked);
    });
    return init;
  });

  if (!items.length) return null;
  const doneCount = items.reduce((acc, _, idx) => acc + (checkedMap[idx] ? 1 : 0), 0);

  return (
    <section className={styles.panelCard}>
      <div className={styles.panelHeader}>
        <h4 className={styles.panelTitle}>{title}</h4>
        <span className={styles.badge}>
          {doneCount} / {items.length} validé(s)
        </span>
      </div>
      <div className={styles.checklistStack}>
        {items.map((it, idx) => {
          const isDone = Boolean(checkedMap[idx]);
          return (
            <button
              key={`${it.label}-${idx}`}
              type="button"
              className={`${styles.checklistRow} ${isDone ? styles.checklistRowChecked : ""}`}
              onClick={() =>
                setCheckedMap((prev) => ({ ...prev, [idx]: !prev[idx] }))
              }
            >
              <span style={{ marginTop: 1, flexShrink: 0 }}>
                {isDone ? <CheckSquare size={16} /> : <Square size={16} />}
              </span>
              <span style={{ flex: 1, minWidth: 0 }}>
                <span
                  style={{
                    display: "block",
                    fontSize: 13,
                    fontWeight: 600,
                    textDecoration: isDone ? "line-through" : "none",
                  }}
                >
                  {it.label}
                </span>
                {it.detail && <span className={styles.bentoBody}>{it.detail}</span>}
              </span>
              {it.tag && <span className={styles.badge}>{it.tag}</span>}
            </button>
          );
        })}
      </div>
    </section>
  );
}

export function TimelineBrickWidget({
  title,
  steps,
}: {
  title: string;
  steps: TimelineStepOutput[];
}) {
  if (!steps.length) return null;
  return (
    <section className={styles.panelCard}>
      <div className={styles.panelHeader}>
        <h4 className={styles.panelTitle}>{title}</h4>
        <span className={styles.badge}>{steps.length} étape(s)</span>
      </div>
      <div className={styles.timelineStack}>
        {steps.map((st, idx) => (
          <div key={`${st.date}-${st.title}-${idx}`} className={styles.timelineStep}>
            <div className={styles.panelHeader} style={{ marginBottom: 4 }}>
              <span className={styles.badge}>{st.date}</span>
              {st.badge && <span className={styles.badge}>{st.badge}</span>}
            </div>
            <h5 className={styles.bentoTitle}>{st.title}</h5>
            {st.description && (
              <p className={styles.bentoBody} style={{ marginTop: 4 }}>
                {st.description}
              </p>
            )}
          </div>
        ))}
      </div>
    </section>
  );
}

export function KanbanBrickWidget({
  title,
  columns,
}: {
  title: string;
  columns: KanbanColumnOutput[];
}) {
  if (!columns.length) return null;
  return (
    <section className={styles.panelCard}>
      <div className={styles.panelHeader}>
        <h4 className={styles.panelTitle}>{title}</h4>
      </div>
      <div className={styles.kanbanGrid}>
        {columns.map((col, cIdx) => (
          <div key={`${col.column}-${cIdx}`} className={styles.kanbanColumn}>
            <div className={styles.panelHeader} style={{ marginBottom: 2 }}>
              <strong style={{ fontSize: 12.5 }}>{col.column}</strong>
              <span className={styles.badge}>{col.items?.length ?? 0}</span>
            </div>
            {(col.items ?? []).map((item, iIdx) => (
              <div key={`${item.title}-${iIdx}`} className={styles.kanbanCard}>
                <div style={{ display: "flex", justifyContent: "space-between", gap: 6 }}>
                  <strong style={{ fontSize: 12.5 }}>{item.title}</strong>
                  {item.badge && <span className={styles.badge}>{item.badge}</span>}
                </div>
                {item.detail && <span className={styles.bentoBody}>{item.detail}</span>}
              </div>
            ))}
          </div>
        ))}
      </div>
    </section>
  );
}

export function ComparisonBrickWidget({
  title,
  data,
}: {
  title: string;
  data: ComparisonOutputData;
}) {
  const options = data.options ?? [];
  if (!options.length) return null;
  return (
    <section className={styles.panelCard}>
      <div className={styles.panelHeader}>
        <h4 className={styles.panelTitle}>{title}</h4>
      </div>
      {data.verdict && (
        <div className={styles.noticeBanner} style={{ marginBottom: 12 }}>
          <strong>Verdict :</strong> {data.verdict}
        </div>
      )}
      <div className={styles.bentoGrid}>
        {options.map((opt, idx) => (
          <article key={`${opt.name}-${idx}`} className={styles.bentoCard}>
            <div className={styles.panelHeader} style={{ marginBottom: 4 }}>
              <h5 className={styles.bentoTitle}>{opt.name}</h5>
              <div style={{ display: "inline-flex", gap: 5 }}>
                {opt.badge && <span className={styles.badge}>{opt.badge}</span>}
                {typeof opt.score === "number" && (
                  <span className={styles.badge}>{opt.score}/100</span>
                )}
              </div>
            </div>
            {opt.pros && opt.pros.length > 0 && (
              <div style={{ fontSize: 12.5 }}>
                <strong className={styles.tonePositive}>Points forts</strong>
                <ul style={{ margin: "4px 0 0", paddingLeft: 18 }}>
                  {opt.pros.map((p) => (
                    <li key={p}>{p}</li>
                  ))}
                </ul>
              </div>
            )}
            {opt.cons && opt.cons.length > 0 && (
              <div style={{ fontSize: 12.5, marginTop: 4 }}>
                <strong className={styles.toneNegative}>Vigilances</strong>
                <ul style={{ margin: "4px 0 0", paddingLeft: 18 }}>
                  {opt.cons.map((c) => (
                    <li key={c}>{c}</li>
                  ))}
                </ul>
              </div>
            )}
          </article>
        ))}
      </div>
    </section>
  );
}

export function FlashcardsBrickWidget({
  title,
  cards,
}: {
  title: string;
  cards: FlashcardBrickOutput[];
}) {
  const mapped: Flashcard[] = useMemo(
    () =>
      cards
        .filter((c) => c.recto && c.verso)
        .map((c, idx) => ({
          id: idx + 1,
          category: c.category || "Révision",
          recto: c.recto,
          verso: c.verso,
        })),
    [cards],
  );
  if (!mapped.length) return null;
  return (
    <section className={styles.panelCard}>
      <LearnFlashcards flashcards={mapped} title={title} />
    </section>
  );
}

// ---------------------------------------------------------------------------
// Brique d'entrée : Mix Pondéré Multi-Choix à Jauges Auto-Équilibrées (100 %)
// ---------------------------------------------------------------------------

function normalizeWeightsTo100(
  order: string[],
  rawWeights: Record<string, number>,
): Record<string, number> {
  if (order.length === 0) return {};
  if (order.length === 1) return { [order[0]]: 100 };

  const positiveSum = order.reduce(
    (acc, k) => acc + Math.max(0, Number(rawWeights[k]) || 0),
    0,
  );
  const out: Record<string, number> = {};
  let running = 0;

  if (positiveSum <= 0) {
    const even = Math.floor(100 / order.length);
    order.forEach((k, idx) => {
      if (idx === order.length - 1) {
        out[k] = 100 - running;
      } else {
        out[k] = even;
        running += even;
      }
    });
    return out;
  }

  order.forEach((k, idx) => {
    if (idx === order.length - 1) {
      out[k] = Math.max(0, 100 - running);
    } else {
      const scaled = Math.round(((Math.max(0, Number(rawWeights[k]) || 0)) / positiveSum) * 100);
      out[k] = scaled;
      running += scaled;
    }
  });
  return out;
}

export function parseWeightedMixString(
  rawValue: string,
  options: string[],
): { order: string[]; weights: Record<string, number> } {
  const order: string[] = [];
  const weights: Record<string, number> = {};

  // Nettoie les options potentiellement sérialisées `{'label': 'Protéines', 'default': 40}`
  const cleanOptions: string[] = [];
  const defaultWeightsFromOptions: Record<string, number> = {};
  for (const rawOpt of options) {
    const clean = sanitizeComponentOptionLabel(rawOpt);
    if (!clean) continue;
    if (!cleanOptions.includes(clean)) cleanOptions.push(clean);
    const w = extractOptionDefaultWeight(rawOpt);
    if (w !== null) defaultWeightsFromOptions[clean] = w;
  }

  for (const part of (rawValue || "").split(/[,;]+/)) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    // Ignore les fragments parasites `default': 40}` issus d'un ancien split sur virgule
    if (/^['"]?(?:default|weight|pct|percent|percentage)['"]?\s*:/i.test(trimmed)) {
      continue;
    }
    const m1 = /^(\d{1,3})\s*%\s*(.+)$/.exec(trimmed);
    const m2 = !m1 ? /^(.+?)\s*[:=]\s*(\d{1,3})\s*%?$/.exec(trimmed) : null;
    if (m1) {
      const label = sanitizeComponentOptionLabel(m1[2]);
      if (label && !order.includes(label)) {
        order.push(label);
        weights[label] = Number(m1[1]);
      }
    } else if (m2) {
      const label = sanitizeComponentOptionLabel(m2[1]);
      if (label && !order.includes(label)) {
        order.push(label);
        weights[label] = Number(m2[2]);
      }
    }
  }

  if (order.length === 0 && cleanOptions.length > 0) {
    const weightedKeys = cleanOptions.filter((k) => defaultWeightsFromOptions[k] !== undefined);
    if (weightedKeys.length >= 2) {
      return {
        order: weightedKeys,
        weights: normalizeWeightsTo100(weightedKeys, defaultWeightsFromOptions),
      };
    }
    if (cleanOptions.length >= 2) {
      return {
        order: [cleanOptions[0], cleanOptions[1]],
        weights: { [cleanOptions[0]]: 80, [cleanOptions[1]]: 20 },
      };
    }
    return { order: [cleanOptions[0]], weights: { [cleanOptions[0]]: 100 } };
  }

  return { order, weights: normalizeWeightsTo100(order, weights) };
}

export function formatWeightedMixString(
  order: string[],
  weights: Record<string, number>,
): string {
  return order.map((k) => `${weights[k] ?? 0}% ${k}`).join(", ");
}

export function WeightedMixInputWidget({
  label,
  required,
  options,
  value,
  onChange,
}: {
  label: string;
  required?: boolean;
  options: string[];
  value: string;
  onChange: (formatted: string) => void;
}) {
  const [customStyleText, setCustomStyleText] = useState("");
  const [extraOptions, setExtraOptions] = useState<string[]>([]);

  const parsed = useMemo(
    () => parseWeightedMixString(value, options),
    [options, value],
  );

  const allOptions = useMemo(() => {
    const merged: string[] = [];
    for (const rawOpt of options) {
      const clean = sanitizeComponentOptionLabel(rawOpt);
      if (clean && !merged.includes(clean)) merged.push(clean);
    }
    for (const item of [...extraOptions, ...parsed.order]) {
      const clean = sanitizeComponentOptionLabel(item);
      if (clean && !merged.includes(clean)) merged.push(clean);
    }
    return merged;
  }, [extraOptions, options, parsed.order]);

  function commit(nextOrder: string[], nextWeights: Record<string, number>) {
    if (nextOrder.length === 0) {
      onChange("");
      return;
    }
    const norm = normalizeWeightsTo100(nextOrder, nextWeights);
    onChange(formatWeightedMixString(nextOrder, norm));
  }

  function toggleOption(opt: string) {
    const exists = parsed.order.includes(opt);
    if (exists) {
      if (parsed.order.length <= 1 && required) return;
      const remainingOrder = parsed.order.filter((k) => k !== opt);
      commit(remainingOrder, parsed.weights);
      return;
    }

    const nextOrder = [...parsed.order, opt];
    if (nextOrder.length === 1) {
      commit(nextOrder, { [opt]: 100 });
      return;
    }
    // Give 20% to the newly added style and scale existing ones to 80%
    const scaledExisting: Record<string, number> = {};
    for (const k of parsed.order) {
      scaledExisting[k] = (parsed.weights[k] ?? 0) * 0.8;
    }
    scaledExisting[opt] = 20;
    commit(nextOrder, scaledExisting);
  }

  function adjustSlider(targetKey: string, rawPct: number) {
    const clamped = Math.max(0, Math.min(100, Math.round(rawPct)));
    if (parsed.order.length <= 1) {
      onChange(formatWeightedMixString(parsed.order, { [targetKey]: 100 }));
      return;
    }
    const others = parsed.order.filter((k) => k !== targetKey);
    const remaining = 100 - clamped;
    const othersSum = others.reduce((acc, k) => acc + (parsed.weights[k] ?? 0), 0);
    const nextWeights: Record<string, number> = { [targetKey]: clamped };
    let used = 0;

    others.forEach((k, idx) => {
      if (idx === others.length - 1) {
        nextWeights[k] = Math.max(0, remaining - used);
      } else if (othersSum <= 0) {
        const share = Math.floor(remaining / others.length);
        nextWeights[k] = share;
        used += share;
      } else {
        const share = Math.round(((parsed.weights[k] ?? 0) / othersSum) * remaining);
        nextWeights[k] = share;
        used += share;
      }
    });

    onChange(formatWeightedMixString(parsed.order, nextWeights));
  }

  function handleAddCustomOption() {
    const clean = customStyleText.trim();
    if (!clean) return;
    if (!allOptions.includes(clean)) {
      setExtraOptions((prev) => [...prev, clean]);
    }
    setCustomStyleText("");
    if (!parsed.order.includes(clean)) {
      toggleOption(clean);
    }
  }

  return (
    <div className={styles.fieldGroup}>
      <div className={styles.fieldLabel}>
        <span>
          {label}
          {required ? " *" : ""}
        </span>
        <span className={styles.badge}>Total : 100 %</span>
      </div>

      {/* Pastilles multi-sélection de tous les styles disponibles */}
      <div className={styles.chipRow}>
        {allOptions.map((opt) => {
          const active = parsed.order.includes(opt);
          const pct = parsed.weights[opt];
          return (
            <button
              key={opt}
              type="button"
              className={`${styles.chip} ${active ? styles.chipActive : ""}`}
              onClick={() => toggleOption(opt)}
            >
              {opt}
              {active && pct !== undefined ? ` · ${pct}%` : ""}
            </button>
          );
        })}
      </div>

      {/* Jauges interactives couplées à 100 % */}
      {parsed.order.length > 0 && (
        <div className={styles.weightedMixCard}>
          <div className={styles.weightedBar} aria-hidden="true">
            {parsed.order.map((k, idx) => (
              <div
                key={k}
                className={styles.weightedBarSegment}
                style={{
                  width: `${parsed.weights[k] ?? 0}%`,
                  opacity: Math.max(0.35, 1 - idx * 0.22),
                }}
              />
            ))}
          </div>

          {parsed.order.map((k) => {
            const pct = parsed.weights[k] ?? 0;
            return (
              <div key={`slider-${k}`} className={styles.weightedRow}>
                <span
                  style={{
                    fontWeight: 600,
                    overflow: "hidden",
                    textOverflow: "ellipsis",
                    whiteSpace: "nowrap",
                  }}
                  title={k}
                >
                  {k}
                </span>
                <input
                  type="range"
                  min={0}
                  max={100}
                  step={5}
                  value={pct}
                  aria-label={`Pourcentage ${k}`}
                  onChange={(ev) => adjustSlider(k, Number(ev.target.value))}
                />
                <span className={styles.badge} style={{ justifyContent: "center" }}>
                  {pct}%
                </span>
                <button
                  type="button"
                  className={styles.btn}
                  style={{ minHeight: 26, padding: "2px 5px" }}
                  disabled={parsed.order.length <= 1 && Boolean(required)}
                  aria-label={`Retirer ${k}`}
                  onClick={() => toggleOption(k)}
                >
                  <X size={12} />
                </button>
              </div>
            );
          })}
        </div>
      )}

      {/* Ajout rapide d'un élément personnalisé à la volée */}
      <div style={{ display: "flex", gap: 6 }}>
        <input
          type="text"
          className={styles.input}
          style={{ padding: "6px 10px", fontSize: 12.5 }}
          placeholder="Ajouter un critère ou élément personnalisé…"
          value={customStyleText}
          onChange={(ev) => setCustomStyleText(ev.target.value)}
          onKeyDown={(ev) => {
            if (ev.key === "Enter") {
              ev.preventDefault();
              handleAddCustomOption();
            }
          }}
        />
        <button
          type="button"
          className={styles.btn}
          style={{ minHeight: 30, padding: "4px 10px" }}
          disabled={!customStyleText.trim()}
          onClick={handleAddCustomOption}
        >
          <Plus size={13} />
          <span>Ajouter</span>
        </button>
      </div>
    </div>
  );
}
