"use client";

import { ChevronDown, ChevronRight, Search } from "lucide-react";
import { useMemo, useState } from "react";
import type {
  AccordionItemOutput,
  DecisionMatrixOutputData,
  ProgressBarsOutputData,
  RadarChartOutputData,
  ScheduleGridOutputData,
} from "@/lib/api";
import styles from "./dynamic-component-renderer.module.css";

const SERIES_COLORS = [
  "var(--prism-indigo, var(--action-bg))",
  "var(--prism-emerald, var(--status-success, currentColor))",
  "var(--prism-amber, var(--status-warning, currentColor))",
];

const TONE_COLOR: Record<string, string> = {
  positive: "var(--prism-emerald, var(--status-success, var(--action-bg)))",
  good: "var(--prism-emerald, var(--status-success, var(--action-bg)))",
  warning: "var(--prism-amber, var(--status-warning, var(--action-bg)))",
  warn: "var(--prism-amber, var(--status-warning, var(--action-bg)))",
  negative: "var(--status-danger, var(--action-bg))",
  danger: "var(--status-danger, var(--action-bg))",
  info: "var(--prism-blue, var(--action-bg))",
  neutral: "var(--action-bg)",
};

export function RadarChartBrickWidget({
  title,
  subtitle,
  data,
}: {
  title: string;
  subtitle?: string;
  data: RadarChartOutputData;
}) {
  const [hoveredAxis, setHoveredAxis] = useState<number | null>(null);
  const axes = Array.isArray(data.axes) ? data.axes.filter(Boolean) : [];
  const series = Array.isArray(data.series) ? data.series.filter((s) => Array.isArray(s.values)) : [];
  const maxVal = Math.max(1, Number(data.max_value) || 100);

  if (axes.length < 3 || series.length === 0) return null;

  const size = 300;
  const cx = size / 2;
  const cy = size / 2;
  const radius = 104;
  const rings = [0.25, 0.5, 0.75, 1];

  function pointAt(axisIdx: number, ratio: number): [number, number] {
    const angle = (Math.PI * 2 * axisIdx) / axes.length - Math.PI / 2;
    const clamped = Math.max(0, Math.min(1, ratio));
    return [cx + Math.cos(angle) * radius * clamped, cy + Math.sin(angle) * radius * clamped];
  }

  return (
    <section className={styles.panelCard}>
      <div className={styles.panelHeader}>
        <div>
          <h4 className={styles.panelTitle}>{title}</h4>
          {subtitle && <p className={styles.panelSub}>{subtitle}</p>}
        </div>
        <div className={styles.chipRow}>
          {series.slice(0, 3).map((s, idx) => (
            <span key={s.name || idx} className={styles.badge}>
              <span
                aria-hidden="true"
                style={{
                  width: 8,
                  height: 8,
                  borderRadius: "50%",
                  background: SERIES_COLORS[idx % SERIES_COLORS.length],
                }}
              />
              {s.name}
            </span>
          ))}
        </div>
      </div>

      <div className={styles.radarLayout}>
        <div className={styles.svgChartWrap} style={{ padding: 12 }}>
          <svg
            viewBox={`0 0 ${size} ${size}`}
            className={styles.svgChartCanvas}
            role="img"
            aria-label={title}
            style={{ maxWidth: 310, margin: "0 auto" }}
          >
            {rings.map((r) => {
              const pts = axes.map((_, i) => pointAt(i, r).join(",")).join(" ");
              return (
                <polygon
                  key={r}
                  points={pts}
                  fill="none"
                  stroke="var(--border-subtle)"
                  strokeWidth={1}
                  strokeDasharray={r < 1 ? "3 3" : undefined}
                />
              );
            })}

            {axes.map((axisLabel, i) => {
              const [x2, y2] = pointAt(i, 1);
              const [lx, ly] = pointAt(i, 1.2);
              const isHover = hoveredAxis === i;
              return (
                <g key={axisLabel}>
                  <line
                    x1={cx}
                    y1={cy}
                    x2={x2}
                    y2={y2}
                    stroke={isHover ? "var(--action-bg)" : "var(--border-subtle)"}
                    strokeWidth={isHover ? 1.5 : 1}
                  />
                  <text
                    x={lx}
                    y={ly}
                    textAnchor="middle"
                    dominantBaseline="middle"
                    fontSize={10.5}
                    fontWeight={isHover ? 700 : 500}
                    fill={isHover ? "var(--ink-primary)" : "var(--ink-muted)"}
                    style={{ cursor: "pointer" }}
                    onMouseEnter={() => setHoveredAxis(i)}
                    onMouseLeave={() => setHoveredAxis(null)}
                  >
                    {axisLabel.length > 14 ? `${axisLabel.slice(0, 13)}…` : axisLabel}
                  </text>
                </g>
              );
            })}

            {series.slice(0, 3).map((s, sIdx) => {
              const color = SERIES_COLORS[sIdx % SERIES_COLORS.length];
              const pts = axes
                .map((_, i) => pointAt(i, (Number(s.values[i]) || 0) / maxVal).join(","))
                .join(" ");
              return (
                <g key={s.name || sIdx}>
                  <polygon
                    points={pts}
                    fill={color}
                    fillOpacity={sIdx === 0 ? 0.22 : 0.1}
                    stroke={color}
                    strokeWidth={2}
                    strokeDasharray={sIdx === 1 ? "5 3" : undefined}
                  />
                  {axes.map((_, i) => {
                    const [px, py] = pointAt(i, (Number(s.values[i]) || 0) / maxVal);
                    return (
                      <circle
                        key={`${sIdx}-${i}`}
                        cx={px}
                        cy={py}
                        r={hoveredAxis === i ? 4.5 : 3}
                        fill={color}
                        onMouseEnter={() => setHoveredAxis(i)}
                        onMouseLeave={() => setHoveredAxis(null)}
                      />
                    );
                  })}
                </g>
              );
            })}
          </svg>
        </div>

        <div className={styles.radarLegendList}>
          {axes.map((axis, idx) => (
            <div
              key={axis}
              className={`${styles.radarAxisRow} ${hoveredAxis === idx ? styles.radarAxisRowActive : ""}`}
              onMouseEnter={() => setHoveredAxis(idx)}
              onMouseLeave={() => setHoveredAxis(null)}
            >
              <span className={styles.radarAxisLabel}>{axis}</span>
              <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                {series.slice(0, 3).map((s, sIdx) => (
                  <span key={s.name || sIdx} className={styles.badge}>
                    <span
                      aria-hidden="true"
                      style={{
                        width: 6,
                        height: 6,
                        borderRadius: "50%",
                        background: SERIES_COLORS[sIdx % SERIES_COLORS.length],
                      }}
                    />
                    {Number(s.values[idx]) || 0}/{maxVal}
                  </span>
                ))}
              </div>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}

export function ProgressBarsBrickWidget({
  title,
  subtitle,
  data,
}: {
  title: string;
  subtitle?: string;
  data: ProgressBarsOutputData;
}) {
  const items = Array.isArray(data.items) ? data.items : [];
  if (items.length === 0) return null;

  return (
    <section className={styles.panelCard}>
      <div className={styles.panelHeader}>
        <div>
          <h4 className={styles.panelTitle}>{title}</h4>
          {(subtitle || data.summary) && (
            <p className={styles.panelSub}>{subtitle || data.summary}</p>
          )}
        </div>
        <span className={styles.badge}>{items.length} indicateurs</span>
      </div>

      <div className={styles.progressList}>
        {items.map((item, idx) => {
          const pct = Math.max(
            0,
            Math.min(
              100,
              Number.isFinite(Number(item.pct))
                ? Math.round(Number(item.pct))
                : item.target
                  ? Math.round((Number(item.value) / Number(item.target)) * 100)
                  : Math.round(Number(item.value) || 0),
            ),
          );
          const barColor = TONE_COLOR[item.tone || "neutral"] || TONE_COLOR.neutral;
          const unit = item.unit ? ` ${item.unit}` : "";
          return (
            <div key={`${item.label}-${idx}`} className={styles.progressItem}>
              <div className={styles.progressTop}>
                <span className={styles.progressLabel}>{item.label}</span>
                <div className={styles.progressMetrics}>
                  <span className={styles.progressVal}>
                    {item.value}
                    {item.target !== undefined ? ` / ${item.target}` : ""}
                    {unit}
                  </span>
                  <span className={styles.badge}>{pct}%</span>
                </div>
              </div>
              <div className={styles.progressTrack} role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}>
                <div
                  className={styles.progressFill}
                  style={{ width: `${pct}%`, background: barColor }}
                />
              </div>
              {item.detail && <p className={styles.progressDetail}>{item.detail}</p>}
            </div>
          );
        })}
      </div>
    </section>
  );
}

export function ScheduleGridBrickWidget({
  title,
  subtitle,
  data,
}: {
  title: string;
  subtitle?: string;
  data: ScheduleGridOutputData;
}) {
  const days = Array.isArray(data.days) ? data.days : [];
  const [selectedDay, setSelectedDay] = useState<string>("all");

  if (days.length === 0) return null;

  const visibleDays =
    selectedDay === "all" ? days : days.filter((d) => d.day === selectedDay);

  return (
    <section className={styles.panelCard}>
      <div className={styles.panelHeader}>
        <div>
          <h4 className={styles.panelTitle}>{title}</h4>
          {subtitle && <p className={styles.panelSub}>{subtitle}</p>}
        </div>
        <span className={styles.badge}>{days.length} jour(s)</span>
      </div>

      {days.length > 2 && (
        <div className={styles.chipRow} style={{ marginBottom: 14 }}>
          <button
            type="button"
            className={`${styles.chip} ${selectedDay === "all" ? styles.chipActive : ""}`}
            onClick={() => setSelectedDay("all")}
          >
            Vue complète
          </button>
          {days.map((d) => (
            <button
              key={d.day}
              type="button"
              className={`${styles.chip} ${selectedDay === d.day ? styles.chipActive : ""}`}
              onClick={() => setSelectedDay(d.day)}
            >
              {d.day}
            </button>
          ))}
        </div>
      )}

      <div className={styles.scheduleGrid}>
        {visibleDays.map((dayObj, dIdx) => (
          <article key={`${dayObj.day}-${dIdx}`} className={styles.scheduleDayCard}>
            <div className={styles.scheduleDayHead}>
              <strong>{dayObj.day}</strong>
              {dayObj.subtitle && <span className={styles.badge}>{dayObj.subtitle}</span>}
            </div>
            <div className={styles.scheduleSlotList}>
              {(dayObj.slots || []).map((slot, sIdx) => (
                <div key={`${slot.time}-${sIdx}`} className={styles.scheduleSlot}>
                  <div className={styles.scheduleSlotTop}>
                    <span className={styles.scheduleSlotTime}>{slot.time}</span>
                    {slot.badge && <span className={styles.badge}>{slot.badge}</span>}
                  </div>
                  <div className={styles.scheduleSlotTitle}>{slot.title}</div>
                  {slot.detail && <p className={styles.scheduleSlotDetail}>{slot.detail}</p>}
                </div>
              ))}
            </div>
          </article>
        ))}
      </div>
    </section>
  );
}

export function DecisionMatrixBrickWidget({
  title,
  subtitle,
  data,
}: {
  title: string;
  subtitle?: string;
  data: DecisionMatrixOutputData;
}) {
  const quadrants = Array.isArray(data.quadrants) ? data.quadrants.slice(0, 4) : [];
  if (quadrants.length === 0) return null;

  return (
    <section className={styles.panelCard}>
      <div className={styles.panelHeader}>
        <div>
          <h4 className={styles.panelTitle}>{title}</h4>
          {(subtitle || data.subtitle) && (
            <p className={styles.panelSub}>{subtitle || data.subtitle}</p>
          )}
        </div>
      </div>

      <div className={styles.matrixGrid}>
        {quadrants.map((q, idx) => {
          const accent = TONE_COLOR[q.tone || "neutral"] || TONE_COLOR.neutral;
          return (
            <article
              key={`${q.title}-${idx}`}
              className={styles.matrixQuadrant}
              style={{ borderTop: `3px solid ${accent}` }}
            >
              <div className={styles.matrixQuadrantHead}>
                <h5 className={styles.matrixQuadrantTitle}>{q.title}</h5>
                <span className={styles.badge}>{(q.items || []).length}</span>
              </div>
              <div className={styles.matrixItemList}>
                {(q.items || []).map((item, iIdx) => (
                  <div key={`${item.title}-${iIdx}`} className={styles.matrixItem}>
                    <div className={styles.matrixItemTop}>
                      <strong>{item.title}</strong>
                      {item.badge && <span className={styles.badge}>{item.badge}</span>}
                    </div>
                    {item.detail && <p className={styles.matrixItemDetail}>{item.detail}</p>}
                  </div>
                ))}
              </div>
            </article>
          );
        })}
      </div>
    </section>
  );
}

export function AccordionBrickWidget({
  title,
  subtitle,
  items,
}: {
  title: string;
  subtitle?: string;
  items: AccordionItemOutput[];
}) {
  const [query, setQuery] = useState("");
  const [openIndices, setOpenIndices] = useState<Record<number, boolean>>(() => ({ 0: true }));

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return items
      .map((item, index) => ({ item, index }))
      .filter(({ item }) => {
        if (!q) return true;
        return (
          item.title.toLowerCase().includes(q) ||
          (item.summary || "").toLowerCase().includes(q) ||
          (item.content || "").toLowerCase().includes(q) ||
          (item.bullets || []).some((b) => b.toLowerCase().includes(q))
        );
      });
  }, [items, query]);

  if (!Array.isArray(items) || items.length === 0) return null;

  function setAll(open: boolean) {
    const next: Record<number, boolean> = {};
    items.forEach((_, idx) => {
      next[idx] = open;
    });
    setOpenIndices(next);
  }

  return (
    <section className={styles.panelCard}>
      <div className={styles.panelHeader}>
        <div>
          <h4 className={styles.panelTitle}>{title}</h4>
          {subtitle && <p className={styles.panelSub}>{subtitle}</p>}
        </div>
        <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
          <button
            type="button"
            className={styles.btn}
            style={{ minHeight: 30, padding: "4px 9px", fontSize: 11.5 }}
            onClick={() => setAll(true)}
          >
            Tout déplier
          </button>
          <button
            type="button"
            className={styles.btn}
            style={{ minHeight: 30, padding: "4px 9px", fontSize: 11.5 }}
            onClick={() => setAll(false)}
          >
            Tout replier
          </button>
        </div>
      </div>

      {items.length >= 4 && (
        <div className={styles.accordionSearchWrap}>
          <Search size={14} aria-hidden="true" style={{ color: "var(--ink-muted)", flexShrink: 0 }} />
          <input
            type="search"
            className={styles.accordionSearchInput}
            placeholder="Filtrer les sections…"
            value={query}
            onChange={(ev) => setQuery(ev.target.value)}
          />
        </div>
      )}

      <div className={styles.accordionList}>
        {filtered.map(({ item, index }) => {
          const isOpen = Boolean(openIndices[index]);
          return (
            <div key={`${item.title}-${index}`} className={styles.accordionItem}>
              <button
                type="button"
                className={styles.accordionTrigger}
                aria-expanded={isOpen}
                onClick={() =>
                  setOpenIndices((prev) => ({ ...prev, [index]: !prev[index] }))
                }
              >
                <span className={styles.accordionTriggerLeft}>
                  {isOpen ? <ChevronDown size={15} /> : <ChevronRight size={15} />}
                  <span className={styles.accordionTitleText}>{item.title}</span>
                </span>
                {item.badge && <span className={styles.badge}>{item.badge}</span>}
              </button>
              {!isOpen && item.summary && (
                <p className={styles.accordionSummary}>{item.summary}</p>
              )}
              {isOpen && (
                <div className={styles.accordionBody}>
                  {item.summary && <p className={styles.accordionLead}>{item.summary}</p>}
                  {item.content && <p className={styles.accordionContent}>{item.content}</p>}
                  {Array.isArray(item.bullets) && item.bullets.length > 0 && (
                    <ul className={styles.accordionBullets}>
                      {item.bullets.map((b, bIdx) => (
                        <li key={bIdx}>{b}</li>
                      ))}
                    </ul>
                  )}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </section>
  );
}
