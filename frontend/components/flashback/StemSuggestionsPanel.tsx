"use client";

import { ArrowRight, Loader2, Plus, RefreshCw, Sparkles, X } from "lucide-react";
import { useMemo, useState } from "react";
import type { StemDifficultyBadge, StemSuggestionDto } from "@/lib/flashback/stemExercisesApi";
import { MathText } from "./RichMarkdownMath";
import labStyles from "./StemExerciseLab.module.css";
import styles from "./StudioShell.module.css";

const DIFFICULTY_META: Record<StemDifficultyBadge, { label: string; toneClass: string }> = {
  echauffement: { label: "Échauffement", toneClass: labStyles.diffWarmup ?? "" },
  classique: { label: "Classique", toneClass: labStyles.diffClassic ?? "" },
  approfondissement: { label: "Approfondissement", toneClass: labStyles.diffDeep ?? "" },
  controle: { label: "Type Contrôle", toneClass: labStyles.diffExam ?? "" },
};

const VISUAL_SHORT_LABELS: Record<string, string> = {
  plot: "Courbe",
  variation: "Variations",
  interval: "Intervalles",
  geometry: "Géométrie 2D",
  geo3d: "3D",
  graph: "Graphe",
  stats: "Stats",
  mechanics: "Forces",
  circuit: "Circuit",
  optics: "Optique",
};

export interface StemSuggestionsPanelProps {
  suggestions: StemSuggestionDto[];
  modelId: string;
  loadingSuggestions: boolean;
  generatingSuggestionId: string | null;
  disabled: boolean;
  onRefresh: () => void;
  onLaunchSuggestion: (suggestion: StemSuggestionDto) => void;
  onAddCustomSuggestion: (payload: { title: string; description: string }) => Promise<void>;
  onDeleteSuggestion: (suggestionId: string) => Promise<void>;
}

export function StemSuggestionsPanel({
  suggestions,
  modelId,
  loadingSuggestions,
  generatingSuggestionId,
  disabled,
  onRefresh,
  onLaunchSuggestion,
  onAddCustomSuggestion,
  onDeleteSuggestion,
}: StemSuggestionsPanelProps) {
  const [selectedCategory, setSelectedCategory] = useState<string>("__all__");
  const [showAddForm, setShowAddForm] = useState(false);
  const [customTitle, setCustomTitle] = useState("");
  const [customDesc, setCustomDesc] = useState("");
  const [savingCustom, setSavingCustom] = useState(false);

  const categories = useMemo(() => {
    const seen = new Set<string>();
    const list: string[] = [];
    for (const s of suggestions) {
      if (s.category && !seen.has(s.category)) {
        seen.add(s.category);
        list.push(s.category);
      }
    }
    return list;
  }, [suggestions]);

  const effectiveCategory =
    selectedCategory !== "__all__" && !categories.includes(selectedCategory)
      ? "__all__"
      : selectedCategory;

  const filtered = useMemo(
    () =>
      effectiveCategory === "__all__"
        ? suggestions
        : suggestions.filter((s) => s.category === effectiveCategory),
    [suggestions, effectiveCategory],
  );

  const handleSubmitCustom = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = customDesc.trim();
    if (!trimmed) return;
    setSavingCustom(true);
    try {
      await onAddCustomSuggestion({ title: customTitle.trim(), description: trimmed });
      setCustomTitle("");
      setCustomDesc("");
      setShowAddForm(false);
    } finally {
      setSavingCustom(false);
    }
  };

  return (
    <div className={labStyles.suggestionsWrap}>
      <div className={labStyles.suggestionsHeader}>
        <div className={labStyles.suggestionsTitleGroup}>
          <span className={labStyles.neonBadge}>
            <Sparkles size={13} aria-hidden="true" />
            Propositions sauvées · {modelId.includes("neon") ? "Gemini 4 Neon" : modelId.includes("helium") ? "Gemini Helium" : "Auto"}
          </span>
          <span className={labStyles.suggestionsSubtitle}>
            Liste enregistrée automatiquement pour ce cours — clique pour lancer en 1 clic ou ajoute tes propres idées.
          </span>
        </div>
        <div className={labStyles.row}>
          <button
            type="button"
            className={styles.btnGhost}
            onClick={() => setShowAddForm((v) => !v)}
            disabled={disabled}
          >
            <Plus size={13} aria-hidden="true" />
            <span>Ajouter une idée</span>
          </button>
          <button
            type="button"
            className={styles.btnGhost}
            onClick={onRefresh}
            disabled={loadingSuggestions || disabled}
            title="Régénérer les propositions auto avec l'IA (tes idées perso sont conservées)"
          >
            <RefreshCw
              size={13}
              className={loadingSuggestions ? styles.spinIcon : undefined}
              aria-hidden="true"
            />
            <span>{loadingSuggestions ? "Analyse du cours…" : "Actualiser"}</span>
          </button>
        </div>
      </div>

      {showAddForm && (
        <form onSubmit={(e) => void handleSubmitCustom(e)} className={labStyles.customAddForm}>
          <input
            type="text"
            className={labStyles.topicInput}
            value={customTitle}
            onChange={(e) => setCustomTitle(e.target.value)}
            placeholder="Titre court (optionnel, ex. « Inéquations graphiques f(x) < g(x) »)"
            maxLength={140}
          />
          <input
            type="text"
            className={labStyles.topicInput}
            value={customDesc}
            onChange={(e) => setCustomDesc(e.target.value)}
            placeholder="Décris le type d'exercice à ajouter à ta liste…"
            maxLength={800}
            required
          />
          <div className={labStyles.row}>
            <button
              type="submit"
              className={styles.btnPrimary}
              disabled={savingCustom || !customDesc.trim()}
            >
              {savingCustom ? <Loader2 size={13} className={styles.spinIcon} /> : <Plus size={13} />}
              <span>Enregistrer l&apos;idée</span>
            </button>
            <button
              type="button"
              className={styles.btnGhost}
              onClick={() => setShowAddForm(false)}
              disabled={savingCustom}
            >
              Annuler
            </button>
          </div>
        </form>
      )}

      {categories.length > 1 && !loadingSuggestions && (
        <div className={labStyles.pillGroup} role="group" aria-label="Filtrer par compétence">
          <button
            type="button"
            className={`${labStyles.pill} ${effectiveCategory === "__all__" ? labStyles.pillActive : ""}`}
            onClick={() => setSelectedCategory("__all__")}
          >
            Tout ({suggestions.length})
          </button>
          {categories.map((cat) => (
            <button
              key={cat}
              type="button"
              className={`${labStyles.pill} ${effectiveCategory === cat ? labStyles.pillActive : ""}`}
              onClick={() => setSelectedCategory(cat)}
            >
              {cat}
            </button>
          ))}
        </div>
      )}

      {loadingSuggestions && suggestions.length === 0 ? (
        <div className={labStyles.suggestionsLoading}>
          <Loader2 size={18} className={styles.spinIcon} aria-hidden="true" />
          <span>L&apos;IA analyse ton cours pour préparer 10 pistes d&apos;exercices…</span>
        </div>
      ) : (
        <div className={labStyles.suggestionsGrid}>
          {filtered.map((item) => {
            const diff = DIFFICULTY_META[item.difficulty_badge] ?? DIFFICULTY_META.classique;
            const isLaunching = generatingSuggestionId === item.id;
            return (
              <div key={item.id} className={labStyles.suggestionCard}>
                <div className={labStyles.suggestionCardTop}>
                  <span className={labStyles.suggestionCategory}>
                    {item.is_custom ? `★ ${item.category}` : item.category}
                  </span>
                  <div className={labStyles.suggestionTopRight}>
                    <span className={`${labStyles.diffBadge} ${diff.toneClass}`}>{diff.label}</span>
                    <button
                      type="button"
                      className={labStyles.suggestionDeleteBtn}
                      onClick={() => void onDeleteSuggestion(item.id)}
                      aria-label={`Retirer ${item.title}`}
                      title="Retirer cette proposition de la liste"
                    >
                      <X size={12} aria-hidden="true" />
                    </button>
                  </div>
                </div>
                <strong className={labStyles.suggestionTitle}>
                  <MathText text={item.title} />
                </strong>
                <p className={labStyles.suggestionSummary}>
                  <MathText text={item.summary} />
                </p>
                <div className={labStyles.suggestionFooter}>
                  <div className={labStyles.suggestionVisualTags}>
                    {item.visual_types.slice(0, 2).map((v) => (
                      <span key={v} className={labStyles.visualTag}>
                        {VISUAL_SHORT_LABELS[v] ?? v}
                      </span>
                    ))}
                  </div>
                  <button
                    type="button"
                    className={labStyles.suggestionLaunchBtn}
                    onClick={() => onLaunchSuggestion(item)}
                    disabled={disabled}
                  >
                    {isLaunching ? (
                      <>
                        <Loader2 size={12} className={styles.spinIcon} aria-hidden="true" />
                        Génération…
                      </>
                    ) : (
                      <>
                        Lancer
                        <ArrowRight size={12} aria-hidden="true" />
                      </>
                    )}
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
