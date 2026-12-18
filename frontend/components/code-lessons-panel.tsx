"use client";

import { BookOpen, Code2, LoaderCircle, Sparkles } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import {
  fetchCodeLessons,
  generateCodeLesson,
  type CodeCatalog,
  type CodeLesson,
  type CodeProfile,
} from "@/lib/code-api";
import { CodeEditor } from "./code-editor";
import { OFFLINE_DISABLED_REASON, useOfflineMode } from "@/lib/offline-mode";
import styles from "./code-studio.module.css";

interface CodeLessonsPanelProps {
  profile: CodeProfile;
  catalog: CodeCatalog;
  onPracticeTheme: (theme: string) => void;
}

export function CodeLessonsPanel({ profile, catalog, onPracticeTheme }: CodeLessonsPanelProps) {
  const techSpec = useMemo(
    () => catalog.techs.find((t) => t.id === profile.tech_id) ?? null,
    [catalog.techs, profile.tech_id]
  );

  const [lessons, setLessons] = useState<CodeLesson[]>([]);
  const [selectedId, setSelectedId] = useState<string>("");
  const [kind, setKind] = useState<"lesson" | "cheatsheet">("lesson");
  const [theme, setTheme] = useState<string>(techSpec?.themes[0] || "Fondamentaux");
  const [loading, setLoading] = useState(true);
  const [generating, setGenerating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { isOffline } = useOfflineMode();

  useEffect(() => {
    let cancelled = false;
    void fetchCodeLessons(profile.id, 25)
      .then((list) => {
        if (cancelled) return;
        setLessons(list);
        setSelectedId((prev) => (list.some((item) => item.id === prev) ? prev : (list[0]?.id ?? "")));
        setError(null);
      })
      .catch((err) => {
        if (cancelled) return;
        setError(err instanceof Error ? err.message : "Impossible de charger les fiches.");
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [profile.id]);

  async function handleGenerate() {
    if (!theme.trim() || generating) return;
    setGenerating(true);
    setError(null);
    try {
      const created = await generateCodeLesson(profile.id, {
        kind,
        theme: theme.trim(),
        level: profile.level,
      });
      setLessons((prev) => [created, ...prev]);
      setSelectedId(created.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Impossible de générer la fiche.");
    } finally {
      setGenerating(false);
    }
  }

  const active = lessons.find((l) => l.id === selectedId) ?? lessons[0] ?? null;

  return (
    <div className={styles.container}>
      <div className={styles.card}>
        <h2 className={styles.cardTitle}>Générer un mini-cours ou une fiche mémo ({profile.tech_label})</h2>
        <div className={styles.row}>
          <select
            className={styles.select}
            value={kind}
            onChange={(e) => setKind(e.target.value as "lesson" | "cheatsheet")}
            aria-label="Type de support"
          >
            <option value="lesson">Mini-cours progressif</option>
            <option value="cheatsheet">Fiche mémo condensée</option>
          </select>
          <input
            type="text"
            className={styles.input}
            value={theme}
            disabled={isOffline}
            onChange={(e) => setTheme(e.target.value)}
            placeholder={isOffline ? OFFLINE_DISABLED_REASON : "Thème à couvrir..."}
            aria-label="Thème de la fiche"
          />
          <button
            type="button"
            className={styles.btnPrimary}
            onClick={() => void handleGenerate()}
            disabled={generating || isOffline}
            title={isOffline ? OFFLINE_DISABLED_REASON : undefined}
          >
            {generating ? <LoaderCircle size={14} className="animate-spin" /> : <Sparkles size={14} />}
            Générer
          </button>
        </div>
      </div>

      {error && (
        <div className={styles.errorBanner} style={{ margin: 0 }} role="alert">
          <span>{error}</span>
        </div>
      )}

      {loading ? (
        <div className={styles.card}>
          <span className={styles.row}>
            <LoaderCircle size={15} className="animate-spin" />
            Chargement des supports...
          </span>
        </div>
      ) : lessons.length === 0 ? (
        <div className={styles.card}>
          <span className={styles.row}>
            <BookOpen size={16} />
            <strong>Aucune fiche générée pour l&apos;instant.</strong>
          </span>
          <p className={styles.muted}>
            Crée ta première fiche mémo ci-dessus puis passe directement à la pratique dans l&apos;éditeur.
          </p>
        </div>
      ) : (
        <div style={{ display: "grid", gridTemplateColumns: "minmax(220px, 280px) 1fr", gap: 16 }}>
          <div className={styles.exerciseList}>
            {lessons.map((item) => (
              <button
                key={item.id}
                type="button"
                className={styles.exerciseRow}
                style={{
                  borderColor: active?.id === item.id ? "var(--accent, #3b82f6)" : undefined,
                }}
                onClick={() => setSelectedId(item.id)}
              >
                <div style={{ minWidth: 0 }}>
                  <div style={{ fontWeight: 600, fontSize: 13.5 }}>{item.title}</div>
                  <div className={styles.muted}>
                    {item.kind === "cheatsheet" ? "Fiche mémo" : "Mini-cours"} · {item.level}
                  </div>
                </div>
              </button>
            ))}
          </div>

          {active && (
            <div className={styles.card}>
              <div className={styles.row} style={{ justifyContent: "space-between" }}>
                <div>
                  <h3 style={{ margin: 0, fontSize: 18 }}>{active.title}</h3>
                  {active.content.summary && <p className={styles.muted}>{active.content.summary}</p>}
                </div>
                <button
                  type="button"
                  className={styles.btnPrimary}
                  onClick={() => onPracticeTheme(active.theme_label || active.title)}
                >
                  <Code2 size={14} />
                  Pratiquer ce thème
                </button>
              </div>

              {(active.content.sections ?? []).map((sec, idx) => (
                <div key={`sec-${idx}`} style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                  <h4 style={{ margin: "6px 0 0", fontSize: 15 }}>{sec.heading}</h4>
                  <div className={styles.prose}>
                    <ReactMarkdown remarkPlugins={[remarkGfm]}>{sec.body_md}</ReactMarkdown>
                  </div>
                  {sec.code_example && (
                    <div style={{ border: "1px solid var(--line)", borderRadius: 8, overflow: "hidden" }}>
                      <CodeEditor
                        value={sec.code_example}
                        language={profile.editor_lang}
                        readOnly
                        minHeight="90px"
                        ariaLabel={`Exemple de code : ${sec.heading}`}
                      />
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
