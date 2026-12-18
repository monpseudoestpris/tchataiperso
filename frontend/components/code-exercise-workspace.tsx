"use client";

import {
  AlertTriangle,
  BookmarkPlus,
  CheckCircle2,
  Eye,
  EyeOff,
  Lightbulb,
  LoaderCircle,
  Play,
  RotateCcw,
  Sparkles,
  XCircle,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import {
  addCodeCards,
  generateCodeExercise,
  saveCodeDraft,
  submitCodeExercise,
  type CodeCatalog,
  type CodeConceptCardInput,
  type CodeExercise,
  type CodeExerciseKindId,
  type CodeLevelId,
  type CodeProfile,
} from "@/lib/code-api";
import { CodeCoachDrawer } from "./code-coach-drawer";
import { CodeEditor } from "./code-editor";
import { OFFLINE_DISABLED_REASON, useOfflineMode } from "@/lib/offline-mode";
import styles from "./code-studio.module.css";

interface CodeExerciseWorkspaceProps {
  profile: CodeProfile;
  catalog: CodeCatalog;
  exercise: CodeExercise | null;
  onExerciseChange: (next: CodeExercise) => void;
  onProfileUpdate: (next: CodeProfile) => void;
  initialTheme?: string;
}

export function CodeExerciseWorkspace({
  profile,
  catalog,
  exercise,
  onExerciseChange,
  onProfileUpdate,
  initialTheme = "",
}: CodeExerciseWorkspaceProps) {
  const techSpec = useMemo(
    () => catalog.techs.find((t) => t.id === profile.tech_id) ?? null,
    [catalog.techs, profile.tech_id]
  );

  const [kind, setKind] = useState<CodeExerciseKindId>("write");
  const [level, setLevel] = useState<CodeLevelId>(profile.level);
  const [theme, setTheme] = useState<string>(initialTheme || techSpec?.themes[0] || "Fondamentaux");
  const [generating, setGenerating] = useState(false);

  const [code, setCode] = useState<string>(exercise ? exercise.draft_code || exercise.starter_code : "");
  const [draftState, setDraftState] = useState<"idle" | "saving" | "saved">("idle");
  const [submitting, setSubmitting] = useState(false);
  const [revealedHints, setRevealedHints] = useState(0);
  const { isOffline } = useOfflineMode();
  const [showSolution, setShowSolution] = useState(false);
  const [cardsNotice, setCardsNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const saveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const activeExIdRef = useRef<string | null>(exercise?.id ?? null);

  // Remet à jour l'éditeur uniquement lorsqu'on change d'exercice sélectionné
  const exerciseId = exercise?.id ?? null;
  if (activeExIdRef.current !== exerciseId) {
    activeExIdRef.current = exerciseId;
    setCode(exercise ? exercise.draft_code || exercise.starter_code : "");
    setRevealedHints(0);
    setShowSolution(false);
    setCardsNotice(null);
    setDraftState("idle");
  }

  useEffect(() => {
    return () => {
      if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
    };
  }, []);

  const handleCodeChange = useCallback(
    (next: string) => {
      setCode(next);
      if (!exerciseId) return;
      setDraftState("saving");
      if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
      saveTimerRef.current = setTimeout(() => {
        void saveCodeDraft(exerciseId, next)
          .then(() => setDraftState("saved"))
          .catch(() => setDraftState("idle"));
      }, 900);
    },
    [exerciseId]
  );

  async function handleGenerate() {
    if (generating) return;
    setGenerating(true);
    setError(null);
    try {
      const created = await generateCodeExercise(profile.id, {
        kind,
        level,
        theme: theme.trim() || "Fondamentaux",
      });
      onExerciseChange(created);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Impossible de générer l'exercice.");
    } finally {
      setGenerating(false);
    }
  }

  const handleSubmit = useCallback(async () => {
    if (!exercise || submitting || !code.trim()) return;
    if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
    setSubmitting(true);
    setError(null);
    setCardsNotice(null);
    try {
      const res = await submitCodeExercise(exercise.id, code);
      onExerciseChange(res.exercise);
      onProfileUpdate(res.profile);
      setDraftState("saved");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Échec de la soumission.");
    } finally {
      setSubmitting(false);
    }
  }, [code, exercise, onExerciseChange, onProfileUpdate, submitting]);

  async function handleAddCards() {
    if (!exercise) return;
    const { key_concepts: baseConcepts } = exercise;
    const suggested = exercise.latest_submission?.review.suggested_cards ?? [];
    const merged: CodeConceptCardInput[] = [...baseConcepts, ...suggested];
    if (!merged.length) {
      setCardsNotice("Aucune notion à ajouter pour cet exercice.");
      return;
    }
    try {
      const res = await addCodeCards(profile.id, {
        exercise_id: exercise.id,
        theme_label: exercise.theme_label,
        cards: merged,
      });
      onProfileUpdate(res.profile);
      setCardsNotice(
        res.added > 0
          ? `${res.added} flashcard(s) ajoutée(s) au deck SM-2.`
          : "Ces notions sont déjà dans ton deck SM-2."
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : "Impossible d'ajouter les flashcards.");
    }
  }

  const latestReview = exercise?.latest_submission?.review ?? null;
  const lineComments = latestReview?.line_comments ?? [];

  return (
    <div style={{ display: "flex", flexDirection: "column", flex: 1, minHeight: 0 }}>
      {/* Barre de génération d'exercice */}
      <div className={styles.editorToolbar}>
        <div className={styles.editorToolbarGroup} style={{ flex: 1 }}>
          <select
            className={styles.select}
            value={kind}
            onChange={(e) => setKind(e.target.value as CodeExerciseKindId)}
            aria-label="Format d'exercice"
          >
            {catalog.exercise_kinds.map((k) => (
              <option key={k.id} value={k.id}>
                {k.short_label} — {k.label}
              </option>
            ))}
          </select>

          <select
            className={styles.select}
            value={level}
            onChange={(e) => setLevel(e.target.value as CodeLevelId)}
            aria-label="Niveau de difficulté"
          >
            {catalog.levels.map((lv) => (
              <option key={lv.id} value={lv.id}>
                {lv.label}
              </option>
            ))}
          </select>

          <input
            type="text"
            className={styles.input}
            value={theme}
            onChange={(e) => setTheme(e.target.value)}
            list="code-studio-themes"
            placeholder="Thème (ex: Décorateurs, Jointures SQL, Ownership...)"
            aria-label="Thème de l'exercice"
          />
          <datalist id="code-studio-themes">
            {(techSpec?.themes ?? []).map((t) => (
              <option key={t} value={t} />
            ))}
          </datalist>
        </div>

        <button
          type="button"
          className={styles.btnPrimary}
          onClick={() => void handleGenerate()}
          disabled={generating || isOffline}
          title={isOffline ? OFFLINE_DISABLED_REASON : undefined}
        >
          {generating ? <LoaderCircle size={15} className="animate-spin" /> : <Sparkles size={15} />}
          {generating ? "Génération..." : "Nouvel exercice"}
        </button>
      </div>

      {error && (
        <div className={styles.errorBanner} role="alert">
          <span>{error}</span>
          <button type="button" className={styles.btnGhost} onClick={() => setError(null)}>
            Fermer
          </button>
        </div>
      )}

      {!exercise ? (
        <div className={styles.container}>
          <div className={styles.card}>
            <h2 className={styles.cardTitle}>Prêt à coder en {profile.tech_label} ?</h2>
            <p className={styles.muted}>
              Choisis un format (Implémentation, Debug, Code à trous, Refactoring), un niveau de difficulté et un thème
              ci-dessus, puis clique sur <strong>Nouvel exercice</strong> pour ouvrir l&apos;atelier split-view.
            </p>
            <div className={styles.row}>
              {(techSpec?.themes ?? []).slice(0, 4).map((t) => (
                <button
                  key={t}
                  type="button"
                  className={styles.btn}
                  onClick={() => setTheme(t)}
                >
                  {t}
                </button>
              ))}
            </div>
          </div>
        </div>
      ) : (
        <div className={styles.workspace}>
          {/* PANNEAU GAUCHE : Énoncé, tests, indices, revue IA, coach */}
          <section className={styles.leftPane} aria-label="Énoncé et revue de l'exercice">
            <div className={styles.row} style={{ justifyContent: "space-between" }}>
              <div className={styles.row}>
                <span className={styles.pill}>{exercise.level}</span>
                <span className={styles.pill}>{exercise.kind}</span>
                {exercise.status === "passed" && (
                  <span className={`${styles.pill} ${styles.pillPass}`}>
                    <CheckCircle2 size={13} /> Réussi ({exercise.best_score_pct}%)
                  </span>
                )}
              </div>
              <span className={styles.muted}>{exercise.attempts_count} essai(s)</span>
            </div>

            <h2 style={{ margin: 0, fontSize: 17, textWrap: "balance" }}>{exercise.title}</h2>

            <div className={styles.prose}>
              <ReactMarkdown remarkPlugins={[remarkGfm]}>{exercise.prompt_md}</ReactMarkdown>
            </div>

            {exercise.tests.length > 0 && (
              <div className={styles.card}>
                <h3 className={styles.cardTitle}>Cas de test attendus</h3>
                {exercise.tests.map((tc, idx) => (
                  <div key={`${tc.name}-${idx}`} className={styles.testItem}>
                    <strong>{tc.name}</strong>
                    {tc.input && <span className={styles.muted}>Entrée : <code>{tc.input}</code></span>}
                    {tc.expected && <span className={styles.muted}>Attendu : <code>{tc.expected}</code></span>}
                  </div>
                ))}
              </div>
            )}

            {/* Indices progressifs */}
            {exercise.hints.length > 0 && (
              <div className={styles.card}>
                <div className={styles.row} style={{ justifyContent: "space-between" }}>
                  <h3 className={styles.cardTitle}>
                    <Lightbulb size={14} style={{ display: "inline", marginRight: 6 }} />
                    Indices progressifs ({revealedHints}/{exercise.hints.length})
                  </h3>
                  {revealedHints < exercise.hints.length && (
                    <button
                      type="button"
                      className={styles.btn}
                      onClick={() => setRevealedHints((n) => Math.min(exercise.hints.length, n + 1))}
                    >
                      Révéler l&apos;indice {revealedHints + 1}
                    </button>
                  )}
                </div>
                {exercise.hints.slice(0, revealedHints).map((hint, idx) => (
                  <div key={`hint-${idx}`} className={styles.testItem}>
                    <strong>Indice {idx + 1}</strong>
                    <span>{hint}</span>
                  </div>
                ))}
              </div>
            )}

            {/* Revue de code IA après soumission */}
            {latestReview && (
              <div className={styles.card}>
                <div className={styles.row} style={{ justifyContent: "space-between" }}>
                  <h3 className={styles.cardTitle}>Revue de l&apos;agent</h3>
                  <span
                    className={`${styles.pill} ${
                      latestReview.verdict === "passed"
                        ? styles.pillPass
                        : latestReview.verdict === "partial"
                          ? styles.pillWarn
                          : styles.pillErr
                    }`}
                  >
                    {latestReview.verdict === "passed"
                      ? "Validé"
                      : latestReview.verdict === "partial"
                        ? "Partiel"
                        : "À corriger"}{" "}
                    · {latestReview.score_pct}/100
                  </span>
                </div>

                <p className={styles.prose} style={{ margin: 0 }}>
                  {latestReview.summary}
                </p>

                {latestReview.test_results.length > 0 && (
                  <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                    {latestReview.test_results.map((tr, idx) => (
                      <div key={`tr-${idx}`} className={styles.testItem}>
                        <span className={styles.row}>
                          {tr.passed ? (
                            <CheckCircle2 size={14} color="#22c55e" />
                          ) : (
                            <XCircle size={14} color="#ef4444" />
                          )}
                          <strong>{tr.name}</strong>
                        </span>
                        {tr.detail && <span className={styles.muted}>{tr.detail}</span>}
                      </div>
                    ))}
                  </div>
                )}

                {lineComments.length > 0 && (
                  <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                    <strong style={{ fontSize: 12.5 }}>Remarques ligne par ligne (surlignées dans l&apos;éditeur)</strong>
                    {lineComments.map((lc, idx) => (
                      <div key={`lc-${idx}`} className={styles.testItem}>
                        <span className={styles.row}>
                          <AlertTriangle size={13} />
                          <strong>Ligne {lc.line}</strong>
                          <span className={styles.muted}>({lc.severity})</span>
                        </span>
                        <span>{lc.message}</span>
                      </div>
                    ))}
                  </div>
                )}

                {latestReview.improvements.length > 0 && (
                  <div>
                    <strong style={{ fontSize: 12.5 }}>Pistes d&apos;amélioration</strong>
                    <ul style={{ margin: "6px 0 0", paddingLeft: 18, fontSize: 13 }}>
                      {latestReview.improvements.map((imp, idx) => (
                        <li key={`imp-${idx}`}>{imp}</li>
                      ))}
                    </ul>
                  </div>
                )}

                <div className={styles.row}>
                  <button type="button" className={styles.btn} onClick={() => void handleAddCards()}>
                    <BookmarkPlus size={14} />
                    Ajouter en Flashcards SM-2
                  </button>
                  {cardsNotice && <span className={styles.muted}>{cardsNotice}</span>}
                </div>
              </div>
            )}

            {/* Mini-chat Coach Socratique */}
            <CodeCoachDrawer
              exerciseId={exercise.id}
              currentCode={code}
              messages={exercise.coach_messages}
              onMessagesChange={(msgs) => onExerciseChange({ ...exercise, coach_messages: msgs })}
            />
          </section>

          {/* PANNEAU DROIT : Éditeur CodeMirror 6 + Solution */}
          <section className={styles.rightPane} aria-label="Éditeur de code">
            <div className={styles.editorToolbar}>
              <div className={styles.editorToolbarGroup}>
                <span className={styles.techBadge}>{profile.editor_lang.toUpperCase()}</span>
                <span className={styles.muted}>
                  {draftState === "saving"
                    ? "Enregistrement..."
                    : draftState === "saved"
                      ? "Brouillon enregistré"
                      : "Ctrl+Entrée pour soumettre"}
                </span>
              </div>

              <div className={styles.editorToolbarGroup}>
                <button
                  type="button"
                  className={styles.btn}
                  onClick={() => handleCodeChange(exercise.starter_code)}
                  title="Réinitialiser avec le squelette de départ"
                >
                  <RotateCcw size={14} />
                  Réinitialiser
                </button>
                <button
                  type="button"
                  className={styles.btn}
                  onClick={() => setShowSolution((s) => !s)}
                >
                  {showSolution ? <EyeOff size={14} /> : <Eye size={14} />}
                  {showSolution ? "Masquer solution" : "Solution"}
                </button>
                <button
                  type="button"
                  className={styles.btnPrimary}
                  disabled={submitting || !code.trim() || isOffline}
                  title={isOffline ? OFFLINE_DISABLED_REASON : undefined}
                  onClick={() => void handleSubmit()}
                >
                  {submitting ? <LoaderCircle size={14} className="animate-spin" /> : <Play size={14} />}
                  {submitting ? "Analyse..." : "Soumettre"}
                </button>
              </div>
            </div>

            <div className={styles.editorHost}>
              <CodeEditor
                value={code}
                onChange={handleCodeChange}
                language={profile.editor_lang}
                lineComments={lineComments}
                onSubmit={() => void handleSubmit()}
                ariaLabel={`Éditeur ${profile.tech_label}`}
              />
            </div>

            {showSolution && (
              <div className={styles.solutionPane}>
                <div className={styles.solutionHeader}>
                  <span>Solution idiomatique de référence (lecture seule)</span>
                  <button
                    type="button"
                    className={styles.btnGhost}
                    style={{ minHeight: 26, padding: "2px 8px" }}
                    onClick={() => setShowSolution(false)}
                  >
                    Fermer
                  </button>
                </div>
                <div style={{ flex: 1, minHeight: 0, overflow: "auto" }}>
                  <CodeEditor
                    value={exercise.solution_code}
                    language={profile.editor_lang}
                    readOnly
                    minHeight="140px"
                    ariaLabel="Solution de référence"
                  />
                </div>
              </div>
            )}
          </section>
        </div>
      )}
    </div>
  );
}
