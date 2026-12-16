"use client";

import { BookmarkPlus, CheckCircle2, Lightbulb, Loader2, Sigma } from "lucide-react";
import { useState } from "react";
import {
  gradeInlineStemQuestion,
  saveStemExerciseFromChat,
  type StemDiscipline,
  type StemLevel,
  type StemQuestionGradeDto,
} from "@/lib/flashback/stemExercisesApi";
import { MathText } from "@/components/flashback/RichMarkdownMath";
import { ChatDiagramBlock, diagramKindFromLang } from "./ChatDiagramBlock";

interface InlineExerciseQuestion {
  id: string;
  prompt_markdown: string;
  question_type: "numeric" | "mcq" | "open";
  choices: string[];
  expected_answer: string;
  expected_numeric: number | null;
  unit: string;
  tolerance_pct: number;
  hints: string[];
  solution_markdown: string;
  points: number;
}

interface InlineExerciseSpec {
  title: string;
  discipline: StemDiscipline;
  level: StemLevel;
  statement_markdown: string;
  diagrams: Array<{ kind: string; spec: Record<string, unknown> }>;
  questions: InlineExerciseQuestion[];
}

function parseInlineExercise(raw: unknown): InlineExerciseSpec | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const obj = raw as Record<string, unknown>;
  const title = typeof obj.title === "string" && obj.title.trim() ? obj.title.trim() : "Exercice Maths & Physique";
  const disc: StemDiscipline = obj.discipline === "physics" ? "physics" : "math";
  const rawLvl = typeof obj.level === "string" ? obj.level : "terminale";
  const level: StemLevel = (["college", "seconde", "premiere", "terminale", "superieur"].includes(rawLvl)
    ? rawLvl
    : "terminale") as StemLevel;
  const statement = typeof obj.statement_markdown === "string"
    ? obj.statement_markdown
    : typeof obj.statement === "string"
      ? obj.statement
      : "";

  const diagrams: Array<{ kind: string; spec: Record<string, unknown> }> = [];
  if (Array.isArray(obj.diagrams)) {
    for (const d of obj.diagrams.slice(0, 4)) {
      if (d && typeof d === "object" && typeof (d as Record<string, unknown>).kind === "string") {
        const rec = d as Record<string, unknown>;
        if (rec.spec && typeof rec.spec === "object" && !Array.isArray(rec.spec)) {
          diagrams.push({ kind: String(rec.kind), spec: rec.spec as Record<string, unknown> });
        }
      }
    }
  }

  const rawQs = Array.isArray(obj.questions) ? obj.questions : [];
  const questions: InlineExerciseQuestion[] = [];
  rawQs.slice(0, 8).forEach((q, idx) => {
    if (!q || typeof q !== "object") return;
    const rec = q as Record<string, unknown>;
    const prompt = String(rec.prompt_markdown ?? rec.question ?? "").trim();
    if (!prompt) return;
    const rawType = String(rec.question_type ?? "open").toLowerCase();
    const qtype: "numeric" | "mcq" | "open" =
      rawType === "numeric" || rawType === "mcq" ? rawType : "open";
    const hints = Array.isArray(rec.hints)
      ? rec.hints.map((h) => String(h ?? "").trim()).filter(Boolean).slice(0, 3)
      : [];
    questions.push({
      id: String(rec.id ?? `q${idx + 1}`),
      prompt_markdown: prompt,
      question_type: qtype,
      choices: Array.isArray(rec.choices) ? rec.choices.map((c) => String(c ?? "").trim()).filter(Boolean).slice(0, 6) : [],
      expected_answer: String(rec.expected_answer ?? "").trim(),
      expected_numeric: typeof rec.expected_numeric === "number" && Number.isFinite(rec.expected_numeric) ? rec.expected_numeric : null,
      unit: String(rec.unit ?? "").trim(),
      tolerance_pct: typeof rec.tolerance_pct === "number" && Number.isFinite(rec.tolerance_pct) ? rec.tolerance_pct : 2.0,
      hints,
      solution_markdown: String(rec.solution_markdown ?? "").trim(),
      points: typeof rec.points === "number" && Number.isFinite(rec.points) ? rec.points : 4,
    });
  });

  if (questions.length === 0) return null;
  return { title, discipline: disc, level, statement_markdown: statement, diagrams, questions };
}

export function ChatExerciseBlock({
  data,
  onRegenerate,
}: {
  data: unknown;
  onRegenerate?: (prompt: string) => void;
}) {
  const spec = parseInlineExercise(data);
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [revealedHints, setRevealedHints] = useState<Record<string, number>>({});
  const [grades, setGrades] = useState<Record<string, StemQuestionGradeDto>>({});
  const [checkingId, setCheckingId] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [savedNotice, setSavedNotice] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  if (!spec) {
    return (
      <div className="code-block">
        <div className="code-label">
          <span>Exercice interactif vide ou mal formé</span>
        </div>
      </div>
    );
  }

  const handleCheck = async (q: InlineExerciseQuestion) => {
    setCheckingId(q.id);
    setErrorMsg(null);
    try {
      const res = await gradeInlineStemQuestion({
        question_id: q.id,
        prompt_markdown: q.prompt_markdown,
        question_type: q.question_type,
        expected_answer: q.expected_answer,
        expected_numeric: q.expected_numeric,
        tolerance_pct: q.tolerance_pct,
        solution_markdown: q.solution_markdown,
        points: q.points,
        student_answer: answers[q.id] ?? "",
      });
      setGrades((prev) => ({ ...prev, [q.id]: res }));
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Correction indisponible.");
    } finally {
      setCheckingId(null);
    }
  };

  const handleSaveToStudio = async () => {
    setSaving(true);
    setErrorMsg(null);
    try {
      const diagMarkdown = spec.diagrams
        .map((d) => `\n\n\`\`\`clair-${d.kind.replace(/^clair-/, "")}\n${JSON.stringify(d.spec)}\n\`\`\``)
        .join("");
      await saveStemExerciseFromChat({
        discipline: spec.discipline,
        level: spec.level,
        title: spec.title,
        statement_markdown: `${spec.statement_markdown}${diagMarkdown}`.trim(),
        questions: spec.questions as unknown as Array<Record<string, unknown>>,
        visual_types: spec.diagrams.map((d) => d.kind.replace(/^clair-/, "")),
      });
      setSavedNotice("Enregistré dans Studio Cours (Exos Maths & Physique) !");
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Enregistrement impossible.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <section
      aria-label={`Exercice interactif : ${spec.title}`}
      style={{
        border: "1px solid var(--border-subtle)",
        borderRadius: 14,
        padding: "14px 16px",
        margin: "12px 0",
        background: "var(--surface-primary, #ffffff)",
        display: "flex",
        flexDirection: "column",
        gap: 12,
      }}
    >
      <header style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
          <Sigma size={16} aria-hidden="true" style={{ color: "var(--accent-primary)" }} />
          <div>
            <div style={{ fontWeight: 700, fontSize: "0.95rem" }}>{spec.title}</div>
            <div style={{ fontSize: "0.75rem", color: "var(--ink-muted)" }}>
              {spec.discipline === "physics" ? "Physique-Chimie" : "Mathématiques"} · {spec.level}
            </div>
          </div>
        </div>
        <button
          type="button"
          onClick={() => void handleSaveToStudio()}
          disabled={saving || Boolean(savedNotice)}
          style={{
            display: "inline-flex",
            alignItems: "center",
            gap: 5,
            border: "1px solid var(--border-subtle)",
            background: "var(--surface-secondary, transparent)",
            borderRadius: 999,
            padding: "4px 10px",
            fontSize: "0.76rem",
            cursor: "pointer",
            color: "var(--ink-primary)",
          }}
        >
          {saving ? <Loader2 size={12} /> : <BookmarkPlus size={12} />}
          <span>{savedNotice ? "Enregistré" : "Enregistrer dans Studio Cours"}</span>
        </button>
      </header>

      {spec.statement_markdown && (
        <div
          style={{
            fontSize: "0.88rem",
            lineHeight: 1.5,
            padding: "10px 12px",
            border: "1px solid color-mix(in srgb, var(--accent-primary) 26%, var(--border-subtle))",
            background: "var(--surface-subtle, rgba(148,163,184,0.08))",
            borderRadius: 10,
            whiteSpace: "pre-wrap",
          }}
        >
          {spec.statement_markdown}
        </div>
      )}

      {spec.diagrams.map((d, idx) => {
        const dk = diagramKindFromLang(d.kind.startsWith("clair-") ? d.kind : `clair-${d.kind}`);
        if (!dk) return null;
        return <ChatDiagramBlock key={`ex-diag-${idx}`} kind={dk} source={JSON.stringify(d.spec)} compact />;
      })}

      {spec.questions.map((q, idx) => {
        const shownHints = revealedHints[q.id] ?? 0;
        const grade = grades[q.id];
        return (
          <div
            key={q.id}
            style={{
              border: "1px solid var(--border-subtle)",
              borderRadius: 10,
              padding: "10px 12px",
              display: "flex",
              flexDirection: "column",
              gap: 8,
            }}
          >
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
              <strong style={{ fontSize: "0.86rem" }}>Question {idx + 1}</strong>
              {q.hints.length > shownHints && (
                <button
                  type="button"
                  onClick={() => setRevealedHints((prev) => ({ ...prev, [q.id]: shownHints + 1 }))}
                  style={{
                    display: "inline-flex",
                    alignItems: "center",
                    gap: 4,
                    border: "1px solid var(--border-subtle)",
                    background: "transparent",
                    borderRadius: 999,
                    padding: "2px 8px",
                    fontSize: "0.74rem",
                    cursor: "pointer",
                    color: "var(--ink-secondary)",
                  }}
                >
                  <Lightbulb size={12} />
                  <span>Indice {shownHints + 1}/{q.hints.length}</span>
                </button>
              )}
            </div>

            <div style={{ fontSize: "0.87rem" }}>{q.prompt_markdown}</div>

            {shownHints > 0 && (
              <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
                {q.hints.slice(0, shownHints).map((h, hi) => (
                  <div
                    key={`${q.id}-hint-${hi}`}
                    style={{
                      fontSize: "0.8rem",
                      padding: "5px 8px",
                      borderRadius: 6,
                      background: "color-mix(in srgb, #f59e0b 12%, transparent)",
                    }}
                  >
                    <strong>Indice {hi + 1} :</strong> {h}
                  </div>
                ))}
              </div>
            )}

            {q.question_type === "mcq" && q.choices.length > 0 ? (
              <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
                {q.choices.map((ch) => (
                  <button
                    key={ch}
                    type="button"
                    onClick={() => setAnswers((prev) => ({ ...prev, [q.id]: ch }))}
                    style={{
                      border: answers[q.id] === ch ? "1.5px solid var(--accent-primary)" : "1px solid var(--border-subtle)",
                      background: answers[q.id] === ch ? "color-mix(in srgb, var(--accent-primary) 12%, transparent)" : "transparent",
                      borderRadius: 999,
                      padding: "4px 10px",
                      fontSize: "0.8rem",
                      cursor: "pointer",
                      color: "var(--ink-primary)",
                    }}
                  >
                    <MathText text={ch} />
                  </button>
                ))}
              </div>
            ) : (
              <input
                type="text"
                value={answers[q.id] ?? ""}
                onChange={(e) => setAnswers((prev) => ({ ...prev, [q.id]: e.target.value }))}
                placeholder={q.unit ? `Ta réponse (en ${q.unit})…` : "Ta réponse…"}
                style={{
                  width: "100%",
                  padding: "7px 10px",
                  borderRadius: 8,
                  border: "1px solid var(--border-subtle)",
                  background: "var(--surface-primary, #ffffff)",
                  color: "var(--ink-primary)",
                  fontSize: "0.85rem",
                }}
              />
            )}

            <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
              <button
                type="button"
                onClick={() => void handleCheck(q)}
                disabled={checkingId === q.id}
                style={{
                  display: "inline-flex",
                  alignItems: "center",
                  gap: 5,
                  border: 0,
                  background: "var(--accent-primary)",
                  color: "#ffffff",
                  borderRadius: 8,
                  padding: "5px 11px",
                  fontSize: "0.78rem",
                  fontWeight: 600,
                  cursor: "pointer",
                }}
              >
                {checkingId === q.id ? <Loader2 size={12} /> : <CheckCircle2 size={12} />}
                <span>Vérifier</span>
              </button>
            </div>

            {grade && (
              <div
                style={{
                  fontSize: "0.82rem",
                  padding: "7px 10px",
                  borderRadius: 8,
                  background: grade.is_correct
                    ? "color-mix(in srgb, #10b981 12%, transparent)"
                    : "color-mix(in srgb, #f43f5e 10%, transparent)",
                }}
              >
                <strong>{grade.is_correct ? "✓ Correct" : "✗ À revoir"}</strong> — {grade.feedback_markdown}
              </div>
            )}
          </div>
        );
      })}

      {savedNotice && <div style={{ fontSize: "0.8rem", color: "var(--chroma-emerald, #059669)", fontWeight: 600 }}>{savedNotice}</div>}
      {errorMsg && <div style={{ fontSize: "0.8rem", color: "var(--chroma-rose, #e11d48)" }}>{errorMsg}</div>}
      {onRegenerate && (
        <div style={{ display: "flex", justifyContent: "flex-end" }}>
          <button
            type="button"
            onClick={() => onRegenerate(`Génère un autre exercice interactif \`clair-exercise\` sur le même thème (${spec.title}) avec de nouvelles valeurs.`)}
            style={{
              border: "1px solid var(--border-subtle)",
              background: "transparent",
              borderRadius: 8,
              padding: "4px 10px",
              fontSize: "0.76rem",
              cursor: "pointer",
              color: "var(--ink-secondary)",
            }}
          >
            Nouvel exercice similaire
          </button>
        </div>
      )}
    </section>
  );
}
