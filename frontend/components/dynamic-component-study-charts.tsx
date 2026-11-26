"use client";

import {
  AlertTriangle,
  Award,
  BookOpen,
  CheckSquare,
  Eye,
  EyeOff,
  Lightbulb,
  Sigma,
  Sparkles,
  Square,
} from "lucide-react";
import { useId, useMemo, useState } from "react";
import type {
  ChartOutputData,
  ClozeBrickItemOutput,
  ClozeTestItem,
  ExamDrillItemOutput,
  QuizQuestion,
  QuizQuestionOutput,
  StudySheetOutputData,
} from "@/lib/api";
import { LearnCloze } from "./learn-cloze";
import { LearnQuiz } from "./learn-quiz";
import { MathMarkdown } from "./math-markdown";
import styles from "./dynamic-component-renderer.module.css";

// ---------------------------------------------------------------------------
// 1. Quizz QCM Noté & Commenté (`LearnQuiz`)
// ---------------------------------------------------------------------------

export function QuizBrickWidget({
  title,
  subtitle,
  questions,
}: {
  title: string;
  subtitle?: string;
  questions: QuizQuestionOutput[];
}) {
  const mapped: QuizQuestion[] = useMemo(
    () =>
      questions
        .filter((q) => q && q.question && Array.isArray(q.options) && q.options.length >= 2)
        .map((q, idx) => {
          const rec = q as QuizQuestionOutput & { answer?: number };
          const rawAns =
            typeof q.answer_index === "number"
              ? q.answer_index
              : typeof rec.answer === "number"
                ? rec.answer
                : 0;
          return {
            id: idx + 1,
            question: q.question,
            options: q.options,
            answer: Math.max(0, Math.min(q.options.length - 1, rawAns)),
            explanation: q.explanation || "",
          };
        }),
    [questions],
  );

  if (!mapped.length) return null;

  return (
    <section className={styles.panelCard}>
      <LearnQuiz questions={mapped} title={title} subtitle={subtitle} />
    </section>
  );
}

// ---------------------------------------------------------------------------
// 2. Texte à Trous Interactif (`LearnCloze` avec normalisation défensive `[...]`)
// ---------------------------------------------------------------------------

function normalizeClozeBlanks(text: string, missingWords: string[]): string {
  if (!text) return "";
  if (text.includes("[...]")) return text;
  // Convertit `____`, `{{mot}}` ou `[___]` en `[...]` attendu par LearnCloze
  let normalized = text
    .replace(/\{\{[^}]+\}\}/g, "[...]")
    .replace(/\[_{2,}\]/g, "[...]")
    .replace(/_{3,}/g, "[...]");

  if (!normalized.includes("[...]") && missingWords.length > 0) {
    for (const w of missingWords) {
      if (w && normalized.includes(w)) {
        normalized = normalized.replace(w, "[...]");
      }
    }
  }
  return normalized;
}

export function ClozeBrickWidget({
  title,
  subtitle,
  items,
}: {
  title: string;
  subtitle?: string;
  items: ClozeBrickItemOutput[];
}) {
  const mapped: ClozeTestItem[] = useMemo(
    () =>
      items
        .filter((it) => it && (it.text_with_blanks || it.sentence) && Array.isArray(it.missing_words))
        .map((it, idx) => {
          const rawText = it.text_with_blanks || it.sentence || "";
          const normalized = normalizeClozeBlanks(rawText, it.missing_words);
          return {
            id: idx + 1,
            sentence: it.sentence || normalized,
            text_with_blanks: normalized,
            missing_words: it.missing_words,
            hints: it.hints,
            options: it.options,
            explanation: it.explanation,
          };
        }),
    [items],
  );

  if (!mapped.length) return null;

  return (
    <section className={styles.panelCard}>
      <LearnCloze clozeItems={mapped} title={title} subtitle={subtitle} />
    </section>
  );
}

// ---------------------------------------------------------------------------
// 3. Fiche de Révision Express (Définitions, Formules KaTeX, Mnémos & Pièges)
// ---------------------------------------------------------------------------

type SheetTab = "all" | "definitions" | "formulas" | "mnemonics" | "traps";

export function StudySheetBrickWidget({
  title,
  subtitle,
  data,
}: {
  title: string;
  subtitle?: string;
  data: StudySheetOutputData;
}) {
  const [tab, setTab] = useState<SheetTab>("all");
  const [query, setQuery] = useState("");

  const needle = query.trim().toLowerCase();
  const definitions = useMemo(
    () =>
      (data.definitions ?? []).filter(
        (d) =>
          !needle ||
          d.term.toLowerCase().includes(needle) ||
          d.definition.toLowerCase().includes(needle),
      ),
    [data.definitions, needle],
  );
  const formulas = useMemo(
    () =>
      (data.formulas ?? []).filter(
        (f) =>
          !needle ||
          f.name.toLowerCase().includes(needle) ||
          f.latex.toLowerCase().includes(needle) ||
          (f.meaning ?? "").toLowerCase().includes(needle),
      ),
    [data.formulas, needle],
  );
  const mnemonics = useMemo(
    () =>
      (data.mnemonics ?? []).filter(
        (m) =>
          !needle ||
          m.hook.toLowerCase().includes(needle) ||
          m.explanation.toLowerCase().includes(needle),
      ),
    [data.mnemonics, needle],
  );
  const traps = useMemo(
    () =>
      (data.traps ?? []).filter(
        (t) =>
          !needle ||
          t.mistake.toLowerCase().includes(needle) ||
          t.correction.toLowerCase().includes(needle),
      ),
    [data.traps, needle],
  );

  const totalCount =
    (data.definitions?.length ?? 0) +
    (data.formulas?.length ?? 0) +
    (data.mnemonics?.length ?? 0) +
    (data.traps?.length ?? 0);

  if (totalCount === 0) return null;

  return (
    <section className={styles.panelCard}>
      <div className={styles.panelHeader}>
        <div>
          <h4 className={styles.panelTitle}>{title}</h4>
          {subtitle && <p className={styles.panelSub}>{subtitle}</p>}
        </div>
        <input
          type="search"
          className={styles.input}
          style={{ maxWidth: 210, padding: "5px 9px" }}
          placeholder="Rechercher une notion…"
          value={query}
          onChange={(ev) => setQuery(ev.target.value)}
        />
      </div>

      <div className={styles.chipRow} style={{ marginBottom: 12 }}>
        {(
          [
            ["all", `Tout (${totalCount})`],
            ["definitions", `Définitions (${data.definitions?.length ?? 0})`],
            ["formulas", `Formules & Lois (${data.formulas?.length ?? 0})`],
            ["mnemonics", `Mnémos (${data.mnemonics?.length ?? 0})`],
            ["traps", `Pièges d'examen (${data.traps?.length ?? 0})`],
          ] as const
        ).map(([key, label]) => (
          <button
            key={key}
            type="button"
            className={`${styles.chip} ${tab === key ? styles.chipActive : ""}`}
            onClick={() => setTab(key)}
          >
            {label}
          </button>
        ))}
      </div>

      <div className={styles.formStack}>
        {(tab === "all" || tab === "definitions") && definitions.length > 0 && (
          <div className={styles.bentoGrid}>
            {definitions.map((d, idx) => (
              <article key={`def-${d.term}-${idx}`} className={styles.bentoCard}>
                <div style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
                  <BookOpen size={14} />
                  <strong className={styles.bentoTitle}>{d.term}</strong>
                </div>
                <div className={styles.markdownProse}>
                  <MathMarkdown content={d.definition} />
                </div>
                {d.example && (
                  <p className={styles.bentoBody} style={{ fontSize: 12 }}>
                    <strong>Exemple :</strong> {d.example}
                  </p>
                )}
              </article>
            ))}
          </div>
        )}

        {(tab === "all" || tab === "formulas") && formulas.length > 0 && (
          <div className={styles.bentoGrid}>
            {formulas.map((f, idx) => {
              const wrappedLatex = f.latex.includes("$") ? f.latex : `$$${f.latex}$$`;
              return (
                <article key={`form-${f.name}-${idx}`} className={styles.studyFormulaCard}>
                  <div style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
                    <Sigma size={14} />
                    <strong className={styles.bentoTitle}>{f.name}</strong>
                  </div>
                  <div className={styles.studyFormulaMath}>
                    <MathMarkdown content={wrappedLatex} />
                  </div>
                  {f.meaning && <p className={styles.bentoBody}>{f.meaning}</p>}
                </article>
              );
            })}
          </div>
        )}

        {(tab === "all" || tab === "mnemonics") && mnemonics.length > 0 && (
          <div className={styles.bentoGrid}>
            {mnemonics.map((m, idx) => (
              <article key={`mnemo-${idx}`} className={styles.bentoCard}>
                <div style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
                  <Sparkles size={14} />
                  <strong className={styles.bentoTitle}>{m.hook}</strong>
                </div>
                <p className={styles.bentoBody}>{m.explanation}</p>
              </article>
            ))}
          </div>
        )}

        {(tab === "all" || tab === "traps") && traps.length > 0 && (
          <div className={styles.bentoGrid}>
            {traps.map((t, idx) => (
              <article key={`trap-${idx}`} className={styles.bentoCard}>
                <div style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
                  <AlertTriangle size={14} className={styles.toneNegative} />
                  <strong className={styles.toneNegative} style={{ fontSize: 13 }}>
                    À éviter : {t.mistake}
                  </strong>
                </div>
                <p className={styles.bentoBody}>
                  <strong className={styles.tonePositive}>Bon réflexe :</strong> {t.correction}
                </p>
              </article>
            ))}
          </div>
        )}
      </div>
    </section>
  );
}

// ---------------------------------------------------------------------------
// 4. Entraînement Examen / Annales à Corrigé & Barème Caché (Active Recall)
// ---------------------------------------------------------------------------

export function ExamDrillBrickWidget({
  title,
  subtitle,
  items,
}: {
  title: string;
  subtitle?: string;
  items: ExamDrillItemOutput[];
}) {
  const [drafts, setDrafts] = useState<Record<number, string>>({});
  const [hintsOpen, setHintsOpen] = useState<Record<number, boolean>>({});
  const [revealed, setRevealed] = useState<Record<number, boolean>>({});
  const [rubricChecks, setRubricChecks] = useState<Record<string, boolean>>({});
  const [selfGrades, setSelfGrades] = useState<Record<number, 0 | 0.5 | 1>>({});

  if (!items.length) return null;

  const totalPts = items.reduce((acc, it) => acc + (Number(it.points) || 5), 0);
  const gradedIndices = Object.keys(selfGrades).map(Number);
  const earnedPts = items.reduce(
    (acc, it, idx) => acc + (selfGrades[idx] ?? 0) * (Number(it.points) || 5),
    0,
  );
  const scoreOn20 = totalPts > 0 ? ((earnedPts / totalPts) * 20).toFixed(1) : "0.0";

  return (
    <section className={styles.panelCard}>
      <div className={styles.panelHeader}>
        <div>
          <h4 className={styles.panelTitle}>{title}</h4>
          <p className={styles.panelSub}>
            {subtitle ||
              "Rédigez votre raisonnement au brouillon avant de dévoiler le corrigé et de vous auto-évaluer"}
          </p>
        </div>
        <span className={styles.badge}>
          <Award size={13} />
          <span>
            {gradedIndices.length > 0
              ? `Note estimée : ${scoreOn20} / 20`
              : `${items.length} sujet(s) · ${totalPts} pts`}
          </span>
        </span>
      </div>

      <div className={styles.formStack}>
        {items.map((it, idx) => {
          const pts = Number(it.points) || 5;
          const isOpen = Boolean(revealed[idx]);
          const isHint = Boolean(hintsOpen[idx]);
          const grade = selfGrades[idx];

          return (
            <article key={`exam-${idx}`} className={styles.bentoCard}>
              <div className={styles.panelHeader} style={{ marginBottom: 4 }}>
                <strong className={styles.bentoTitle}>Question {idx + 1}</strong>
                <div style={{ display: "inline-flex", gap: 6 }}>
                  {it.difficulty && <span className={styles.badge}>{it.difficulty}</span>}
                  <span className={styles.badge}>{pts} pts</span>
                </div>
              </div>

              <div className={styles.markdownProse}>
                <MathMarkdown content={it.question} />
              </div>

              <textarea
                className={styles.textarea}
                style={{ minHeight: 72 }}
                placeholder="Votre brouillon de réponse (définitions, étapes de démonstration, conclusion)…"
                value={drafts[idx] ?? ""}
                onChange={(ev) =>
                  setDrafts((prev) => ({ ...prev, [idx]: ev.target.value }))
                }
              />

              <div className={styles.chipRow}>
                {it.hint && (
                  <button
                    type="button"
                    className={styles.btn}
                    style={{ minHeight: 30, padding: "4px 10px", fontSize: 12 }}
                    onClick={() =>
                      setHintsOpen((prev) => ({ ...prev, [idx]: !prev[idx] }))
                    }
                  >
                    <Lightbulb size={13} />
                    <span>{isHint ? "Masquer l'indice" : "Voir un indice"}</span>
                  </button>
                )}

                <button
                  type="button"
                  className={`${styles.btn} ${isOpen ? "" : styles.btnPrimary}`}
                  style={{ minHeight: 30, padding: "4px 10px", fontSize: 12 }}
                  onClick={() =>
                    setRevealed((prev) => ({ ...prev, [idx]: !prev[idx] }))
                  }
                >
                  {isOpen ? <EyeOff size={13} /> : <Eye size={13} />}
                  <span>{isOpen ? "Masquer le corrigé" : "Révéler corrigé & barème"}</span>
                </button>
              </div>

              {isHint && it.hint && (
                <div className={styles.noticeBanner} style={{ padding: "10px 12px" }}>
                  <strong>Indice :</strong> {it.hint}
                </div>
              )}

              {isOpen && (
                <div className={styles.examAnswerBox}>
                  <strong style={{ fontSize: 12.5 }}>Corrigé type :</strong>
                  <div className={styles.markdownProse}>
                    <MathMarkdown content={it.model_answer} />
                  </div>

                  {it.rubric && it.rubric.length > 0 && (
                    <div className={styles.checklistStack} style={{ marginTop: 6 }}>
                      <strong style={{ fontSize: 12 }}>Grille de barème :</strong>
                      {it.rubric.map((crit, cIdx) => {
                        const rKey = `${idx}:${cIdx}`;
                        const checked = Boolean(rubricChecks[rKey]);
                        return (
                          <button
                            key={rKey}
                            type="button"
                            className={`${styles.checklistRow} ${
                              checked ? styles.checklistRowChecked : ""
                            }`}
                            style={{ padding: "6px 10px" }}
                            onClick={() =>
                              setRubricChecks((prev) => ({ ...prev, [rKey]: !prev[rKey] }))
                            }
                          >
                            {checked ? <CheckSquare size={14} /> : <Square size={14} />}
                            <span style={{ fontSize: 12 }}>{crit}</span>
                          </button>
                        );
                      })}
                    </div>
                  )}

                  <div className={styles.chipRow} style={{ marginTop: 6 }}>
                    {(
                      [
                        [1, "Maîtrisé (100 %)"],
                        [0.5, "Partiel (50 %)"],
                        [0, "À revoir (0 %)"],
                      ] as const
                    ).map(([val, lbl]) => (
                      <button
                        key={lbl}
                        type="button"
                        className={`${styles.chip} ${grade === val ? styles.chipActive : ""}`}
                        onClick={() =>
                          setSelfGrades((prev) => ({ ...prev, [idx]: val }))
                        }
                      >
                        {lbl}
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </article>
          );
        })}
      </div>
    </section>
  );
}

// ---------------------------------------------------------------------------
// 5. Suite Histogrammes, Courbes Lissées Multi-Séries, Aires & Donut SVG
// ---------------------------------------------------------------------------

export type ChartDisplayMode = "histogram" | "smooth_line" | "area" | "hbar" | "donut";

const SERIES_COLORS = [
  "rgb(37, 99, 235)",
  "rgb(16, 185, 129)",
  "rgb(217, 119, 6)",
  "rgb(139, 92, 246)",
  "rgb(236, 72, 153)",
];

interface NormalizedChartModel {
  unit: string;
  labels: string[];
  series: { name: string; values: number[]; color: string }[];
}

export function normalizeChartModel(
  raw: ChartOutputData,
  fallbackTitle: string,
): NormalizedChartModel {
  const unit = raw.unit || "";
  if (Array.isArray(raw.series) && raw.series.length > 0) {
    const maxLen = Math.max(...raw.series.map((s) => (s.values ?? []).length), 0);
    const labels =
      Array.isArray(raw.labels) && raw.labels.length >= maxLen
        ? raw.labels.slice(0, maxLen)
        : Array.from({ length: maxLen }, (_, i) => raw.labels?.[i] ?? `#${i + 1}`);

    return {
      unit,
      labels,
      series: raw.series.slice(0, 5).map((s, idx) => ({
        name: s.name || `Série ${idx + 1}`,
        values: labels.map((_, vIdx) => Number(s.values?.[vIdx]) || 0),
        color: SERIES_COLORS[idx % SERIES_COLORS.length],
      })),
    };
  }

  const items = Array.isArray(raw.items) ? raw.items : [];
  return {
    unit,
    labels: items.map((it) => it.name),
    series: [
      {
        name: raw.label || fallbackTitle,
        values: items.map((it) => Number(it.value) || 0),
        color: SERIES_COLORS[0],
      },
    ],
  };
}

function buildSmoothSvgPath(pts: { x: number; y: number }[]): string {
  if (pts.length === 0) return "";
  if (pts.length === 1) return `M ${pts[0].x.toFixed(1)} ${pts[0].y.toFixed(1)}`;
  if (pts.length === 2) {
    return `M ${pts[0].x.toFixed(1)} ${pts[0].y.toFixed(1)} L ${pts[1].x.toFixed(1)} ${pts[1].y.toFixed(1)}`;
  }
  let d = `M ${pts[0].x.toFixed(1)} ${pts[0].y.toFixed(1)}`;
  for (let i = 0; i < pts.length - 1; i += 1) {
    const p0 = pts[i - 1] ?? pts[i];
    const p1 = pts[i];
    const p2 = pts[i + 1];
    const p3 = pts[i + 2] ?? p2;
    const cp1x = p1.x + (p2.x - p0.x) / 6;
    const cp1y = p1.y + (p2.y - p0.y) / 6;
    const cp2x = p2.x - (p3.x - p1.x) / 6;
    const cp2y = p2.y - (p3.y - p1.y) / 6;
    d += ` C ${cp1x.toFixed(1)} ${cp1y.toFixed(1)}, ${cp2x.toFixed(1)} ${cp2y.toFixed(1)}, ${p2.x.toFixed(1)} ${p2.y.toFixed(1)}`;
  }
  return d;
}

export function MultiChartBrickWidget({
  title,
  subtitle,
  data,
  initialMode = "histogram",
}: {
  title: string;
  subtitle?: string;
  data: ChartOutputData;
  initialMode?: ChartDisplayMode;
}) {
  const gradUid = useId().replace(/[^a-zA-Z0-9_-]/g, "");
  const model = useMemo(() => normalizeChartModel(data, title), [data, title]);
  const [mode, setMode] = useState<ChartDisplayMode>(initialMode);
  const [hiddenSeries, setHiddenSeries] = useState<Record<number, boolean>>({});
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);

  const visibleSeries = useMemo(
    () => model.series.filter((_, idx) => !hiddenSeries[idx]),
    [hiddenSeries, model.series],
  );

  if (model.labels.length === 0 || model.series.length === 0) return null;

  const activeSeries = visibleSeries.length > 0 ? visibleSeries : model.series;
  const allVals = activeSeries.flatMap((s) => s.values);
  const rawMin = Math.min(0, ...allVals);
  const rawMax = Math.max(1, ...allVals);
  const span = rawMax - rawMin || 1;
  const meanVal =
    allVals.length > 0 ? allVals.reduce((a, b) => a + b, 0) / allVals.length : 0;

  const W = 680;
  const H = 270;
  const padL = 54;
  const padR = 22;
  const padT = 22;
  const padB = 46;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;

  const yToPx = (v: number) => padT + plotH - ((v - rawMin) / span) * plotH;
  const zeroY = yToPx(0);
  const n = model.labels.length;

  return (
    <section className={styles.panelCard}>
      <div className={styles.panelHeader}>
        <div>
          <h4 className={styles.panelTitle}>{title}</h4>
          {(subtitle || data.label) && (
            <p className={styles.panelSub}>{subtitle || data.label}</p>
          )}
        </div>

        <div className={styles.segmentedGroup} role="group" aria-label="Type de graphique">
          {(
            [
              ["histogram", "Histogramme"],
              ["smooth_line", "Courbe"],
              ["area", "Aire"],
              ["hbar", "Barres H."],
              ["donut", "Donut"],
            ] as const
          ).map(([mKey, mLabel]) => (
            <button
              key={mKey}
              type="button"
              className={`${styles.segmentedBtn} ${mode === mKey ? styles.segmentedBtnActive : ""}`}
              onClick={() => setMode(mKey)}
            >
              {mLabel}
            </button>
          ))}
        </div>
      </div>

      {/* Légende cliquable si plusieurs séries */}
      {model.series.length > 1 && mode !== "donut" && (
        <div className={styles.chipRow} style={{ marginBottom: 10 }}>
          {model.series.map((s, idx) => {
            const hidden = Boolean(hiddenSeries[idx]);
            return (
              <button
                key={s.name}
                type="button"
                className={styles.chip}
                style={{ opacity: hidden ? 0.45 : 1, display: "inline-flex", alignItems: "center", gap: 6 }}
                onClick={() =>
                  setHiddenSeries((prev) => ({ ...prev, [idx]: !prev[idx] }))
                }
              >
                <span
                  style={{
                    width: 9,
                    height: 9,
                    borderRadius: 999,
                    background: s.color,
                    display: "inline-block",
                  }}
                />
                <span>{s.name}</span>
              </button>
            );
          })}
        </div>
      )}

      {/* Infobulle d'inspection au survol */}
      {hoverIdx !== null && model.labels[hoverIdx] !== undefined && mode !== "hbar" && mode !== "donut" && (
        <div className={styles.chartHoverBar}>
          <strong>{model.labels[hoverIdx]}</strong>
          {activeSeries.map((s) => (
            <span key={s.name} className={styles.badge}>
              <span
                style={{
                  width: 7,
                  height: 7,
                  borderRadius: 999,
                  background: s.color,
                  display: "inline-block",
                }}
              />
              {s.name} : {s.values[hoverIdx]?.toLocaleString("fr-FR")}
              {model.unit ? ` ${model.unit}` : ""}
            </span>
          ))}
        </div>
      )}

      {mode === "hbar" ? (
        <div className={styles.chartStack}>
          {model.labels.map((lbl, idx) => {
            const val = activeSeries[0]?.values[idx] ?? 0;
            const pct = Math.min(100, Math.round((Math.abs(val) / Math.max(1, Math.abs(rawMax))) * 100));
            return (
              <div key={`${lbl}-${idx}`} className={styles.chartRow}>
                <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                  {lbl}
                </span>
                <div className={styles.chartBarTrack}>
                  <div className={styles.chartBarFill} style={{ width: `${pct}%` }} />
                </div>
                <strong style={{ textAlign: "right" }}>
                  {val.toLocaleString("fr-FR")}
                  {model.unit ? ` ${model.unit}` : ""}
                </strong>
              </div>
            );
          })}
        </div>
      ) : mode === "donut" ? (
        <div className={styles.donutLayout}>
          {(() => {
            const posValues = model.labels.map((lbl, i) => ({
              label: lbl,
              value: Math.max(0, activeSeries[0]?.values[i] ?? 0),
              color: SERIES_COLORS[i % SERIES_COLORS.length],
            }));
            const sum = posValues.reduce((a, b) => a + b.value, 0) || 1;
            const r = 74;
            const circ = 2 * Math.PI * r;
            let offsetAcc = 0;

            return (
              <>
                <svg viewBox="0 0 200 200" className={styles.donutSvg} role="img" aria-label={title}>
                  {posValues.map((seg, i) => {
                    const frac = seg.value / sum;
                    const dash = frac * circ;
                    const strokeOffset = -offsetAcc;
                    offsetAcc += dash;
                    return (
                      <circle
                        key={`${seg.label}-${i}`}
                        cx={100}
                        cy={100}
                        r={r}
                        fill="none"
                        stroke={seg.color}
                        strokeWidth={26}
                        strokeDasharray={`${dash.toFixed(2)} ${circ.toFixed(2)}`}
                        strokeDashoffset={strokeOffset.toFixed(2)}
                        transform="rotate(-90 100 100)"
                      />
                    );
                  })}
                  <text
                    x={100}
                    y={96}
                    textAnchor="middle"
                    fontSize={12}
                    fill="currentColor"
                    opacity={0.65}
                  >
                    Total
                  </text>
                  <text
                    x={100}
                    y={116}
                    textAnchor="middle"
                    fontSize={16}
                    fontWeight={700}
                    fill="currentColor"
                  >
                    {sum.toLocaleString("fr-FR")}
                  </text>
                </svg>
                <div className={styles.donutLegend}>
                  {posValues.map((seg, i) => (
                    <div key={`leg-${seg.label}-${i}`} className={styles.donutLegendRow}>
                      <span style={{ display: "inline-flex", alignItems: "center", gap: 7, minWidth: 0 }}>
                        <span
                          style={{
                            width: 10,
                            height: 10,
                            borderRadius: 999,
                            background: seg.color,
                            flexShrink: 0,
                          }}
                        />
                        <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                          {seg.label}
                        </span>
                      </span>
                      <span className={styles.badge}>
                        {seg.value.toLocaleString("fr-FR")} ({Math.round((seg.value / sum) * 100)}%)
                      </span>
                    </div>
                  ))}
                </div>
              </>
            );
          })()}
        </div>
      ) : (
        <div className={styles.svgChartWrap}>
          <svg
            viewBox={`0 0 ${W} ${H}`}
            className={styles.svgChartCanvas}
            role="img"
            aria-label={title}
            onMouseLeave={() => setHoverIdx(null)}
          >
            <defs>
              {activeSeries.map((s, sIdx) => (
                <linearGradient
                  key={`grad-${sIdx}`}
                  id={`chart-grad-${gradUid}-${sIdx}`}
                  x1="0"
                  y1="0"
                  x2="0"
                  y2="1"
                >
                  <stop offset="0%" stopColor={s.color} stopOpacity={0.34} />
                  <stop offset="100%" stopColor={s.color} stopOpacity={0.02} />
                </linearGradient>
              ))}
            </defs>

            {/* Grille horizontale & graduations Y */}
            {[0, 0.25, 0.5, 0.75, 1].map((t) => {
              const val = rawMin + t * span;
              const y = yToPx(val);
              return (
                <g key={`grid-${t}`}>
                  <line
                    x1={padL}
                    y1={y}
                    x2={W - padR}
                    y2={y}
                    stroke="currentColor"
                    strokeOpacity={t === 0 ? 0.22 : 0.09}
                    strokeDasharray={t === 0 ? undefined : "3 3"}
                  />
                  <text
                    x={padL - 8}
                    y={y + 4}
                    textAnchor="end"
                    fontSize={10.5}
                    fill="currentColor"
                    opacity={0.65}
                  >
                    {Math.round(val * 10) / 10}
                  </text>
                </g>
              );
            })}

            {mode === "histogram" ? (
              <>
                {/* Ligne de moyenne μ en pointillés */}
                {n >= 2 && (
                  <g>
                    <line
                      x1={padL}
                      y1={yToPx(meanVal)}
                      x2={W - padR}
                      y2={yToPx(meanVal)}
                      stroke="rgb(217, 119, 6)"
                      strokeWidth={1.4}
                      strokeDasharray="5 4"
                    />
                    <text
                      x={W - padR - 4}
                      y={Math.max(padT + 10, yToPx(meanVal) - 5)}
                      textAnchor="end"
                      fontSize={10}
                      fontWeight={600}
                      fill="rgb(217, 119, 6)"
                    >
                      μ = {(Math.round(meanVal * 10) / 10).toLocaleString("fr-FR")}
                    </text>
                  </g>
                )}

                {model.labels.map((lbl, i) => {
                  const groupSlot = plotW / n;
                  const innerW = Math.min(54, groupSlot * 0.72);
                  const barW = innerW / activeSeries.length;
                  const startX = padL + i * groupSlot + (groupSlot - innerW) / 2;

                  return (
                    <g
                      key={`bar-grp-${lbl}-${i}`}
                      onMouseEnter={() => setHoverIdx(i)}
                      style={{ cursor: "pointer" }}
                    >
                      {activeSeries.map((s, sIdx) => {
                        const val = s.values[i] ?? 0;
                        const yVal = yToPx(val);
                        const top = Math.min(yVal, zeroY);
                        const height = Math.max(2, Math.abs(zeroY - yVal));
                        const bx = startX + sIdx * barW;
                        return (
                          <g key={`${s.name}-${i}`}>
                            <rect
                              x={bx}
                              y={top}
                              width={Math.max(4, barW - 2)}
                              height={height}
                              rx={4}
                              fill={s.color}
                              fillOpacity={hoverIdx === i ? 1 : 0.86}
                            />
                            {activeSeries.length === 1 && n <= 10 && (
                              <text
                                x={bx + (barW - 2) / 2}
                                y={Math.max(12, top - 5)}
                                textAnchor="middle"
                                fontSize={10}
                                fontWeight={600}
                                fill="currentColor"
                                opacity={0.82}
                              >
                                {Math.round(val * 10) / 10}
                              </text>
                            )}
                          </g>
                        );
                      })}
                    </g>
                  );
                })}
              </>
            ) : (
              <>
                {/* Courbes lissées & Aires dégradées */}
                {hoverIdx !== null && (
                  <line
                    x1={padL + (n === 1 ? plotW / 2 : (hoverIdx / (n - 1)) * plotW)}
                    y1={padT}
                    x2={padL + (n === 1 ? plotW / 2 : (hoverIdx / (n - 1)) * plotW)}
                    y2={padT + plotH}
                    stroke="currentColor"
                    strokeOpacity={0.28}
                    strokeDasharray="3 3"
                  />
                )}

                {activeSeries.map((s, sIdx) => {
                  const pts = model.labels.map((_, i) => ({
                    x: padL + (n === 1 ? plotW / 2 : (i / (n - 1)) * plotW),
                    y: yToPx(s.values[i] ?? 0),
                  }));
                  const linePath = buildSmoothSvgPath(pts);
                  const areaPath =
                    pts.length >= 2
                      ? `${linePath} L ${pts[pts.length - 1].x.toFixed(1)} ${zeroY.toFixed(1)} L ${pts[0].x.toFixed(1)} ${zeroY.toFixed(1)} Z`
                      : "";

                  return (
                    <g key={`curve-${s.name}`}>
                      {mode === "area" && areaPath && (
                        <path d={areaPath} fill={`url(#chart-grad-${gradUid}-${sIdx})`} />
                      )}
                      <path
                        d={linePath}
                        fill="none"
                        stroke={s.color}
                        strokeWidth={2.6}
                        strokeLinecap="round"
                      />
                      {pts.map((pt, i) => (
                        <circle
                          key={`pt-${s.name}-${i}`}
                          cx={pt.x}
                          cy={pt.y}
                          r={hoverIdx === i ? 5.5 : 3.5}
                          fill={s.color}
                          stroke="var(--bg-surface)"
                          strokeWidth={1.6}
                        />
                      ))}
                    </g>
                  );
                })}

                {/* Zones invisibles larges pour le survol fluide */}
                {model.labels.map((lbl, i) => {
                  const slotW = plotW / n;
                  return (
                    <rect
                      key={`hit-${lbl}-${i}`}
                      x={padL + i * slotW}
                      y={padT}
                      width={slotW}
                      height={plotH}
                      fill="transparent"
                      onMouseEnter={() => setHoverIdx(i)}
                    />
                  );
                })}
              </>
            )}

            {/* Étiquettes de l'axe X */}
            {model.labels.map((lbl, i) => {
              const stride = Math.max(1, Math.ceil(n / 8));
              if (i % stride !== 0 && i !== n - 1) return null;
              const cx =
                mode === "histogram"
                  ? padL + (i + 0.5) * (plotW / n)
                  : padL + (n === 1 ? plotW / 2 : (i / (n - 1)) * plotW);
              return (
                <text
                  key={`xlbl-${lbl}-${i}`}
                  x={cx}
                  y={H - 16}
                  textAnchor="middle"
                  fontSize={10.5}
                  fill="currentColor"
                  opacity={0.72}
                >
                  {lbl.length > 13 ? `${lbl.slice(0, 12)}…` : lbl}
                </text>
              );
            })}
          </svg>
        </div>
      )}
    </section>
  );
}
