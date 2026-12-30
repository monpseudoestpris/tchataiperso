/**
 * Helpers purs pour le Studio Fiches de Lecture & Découverte (testables sans DOM).
 */

import type {
  BookFlashcard,
  BookPreferredLength,
  BookQuizMode,
  BookQuizQuestion,
  BookRevisionCount,
  BookRevisionTheme,
  BookSheetDetail,
  BookStudyLevel,
} from "./books-api";

export const REVISION_COUNT_OPTIONS: ReadonlyArray<BookRevisionCount> = [10, 20, 30];

export const REVISION_THEME_OPTIONS: ReadonlyArray<{ id: BookRevisionTheme; label: string }> = [
  { id: "all", label: "Tout le livre (équilibré)" },
  { id: "lecture_comprehension", label: "Lecture & compréhension" },
  { id: "personnages", label: "Personnages" },
  { id: "lieux", label: "Lieux clés" },
  { id: "intrigue", label: "Intrigues & structure" },
  { id: "interet", label: "Intérêt, intention & morale" },
  { id: "style", label: "Style & écriture" },
  { id: "auteur", label: "L'auteur" },
  { id: "contexte_historique", label: "Faits historiques" },
  { id: "citations", label: "Citations clés" },
  { id: "etudes_francais", label: "Études de français" },
  { id: "critiques", label: "Critiques & réception" },
];

export const QUIZ_MODE_OPTIONS: ReadonlyArray<{ id: BookQuizMode; label: string; shortLabel: string }> = [
  { id: "mixte", label: "Complet (Lecture + Compréhension)", shortLabel: "Complet" },
  { id: "controle_lecture", label: "Contrôle de lecture (faits & scènes)", shortLabel: "Contrôle de lecture" },
  { id: "comprehension", label: "Compréhension & Analyse", shortLabel: "Compréhension" },
];

export const STUDY_LEVEL_OPTIONS: ReadonlyArray<{ id: BookStudyLevel; label: string; shortLabel: string }> = [
  { id: "college", label: "Collège / Brevet", shortLabel: "Collège" },
  { id: "lycee", label: "Lycée / Bac de français", shortLabel: "Lycée / Bac" },
  { id: "prepa", label: "Prépa / Supérieur", shortLabel: "Prépa / Sup" },
  { id: "general", label: "Culture générale", shortLabel: "Culture G" },
];

export const FLASHCARD_CATEGORY_LABELS: Record<string, string> = {
  lecture_comprehension: "Lecture & compréhension",
  personnages: "Personnages",
  lieux: "Lieux clés",
  intrigue: "Intrigues",
  interet: "Intérêt & morale",
  style: "Style & écriture",
  auteur: "L'auteur",
  contexte_historique: "Faits historiques",
  citations: "Citations",
  etudes_francais: "Études de Français",
  critiques: "Critiques",
  general: "Général",
};

export const TASTE_GENRE_SUGGESTIONS: readonly string[] = [
  "Roman classique",
  "Littérature contemporaine",
  "Science-Fiction",
  "Fantasy",
  "Policier / Thriller",
  "Essai / Philosophie",
  "Histoire / Biographie",
  "Poésie / Théâtre",
  "Littérature étrangère",
  "BD / Roman graphique",
  "Sciences & Vulgarisation",
];

export const TASTE_MOOD_SUGGESTIONS: readonly string[] = [
  "Rythmé / Page-turner",
  "Introspectif / Psychologique",
  "Sombre / Dystopique",
  "Poétique / Contemplatif",
  "Drôle / Satirique",
  "Érudit / Engagé",
  "Épique / Aventure",
  "Court & Percutant",
];

export const PREFERRED_LENGTH_OPTIONS: ReadonlyArray<{ id: BookPreferredLength; label: string }> = [
  { id: "any", label: "Peu importe" },
  { id: "short", label: "Court (< 200 p.)" },
  { id: "medium", label: "Moyen (200–450 p.)" },
  { id: "long", label: "Pavé (> 450 p.)" },
];

export function studyLevelLabel(level: BookStudyLevel | string): string {
  return STUDY_LEVEL_OPTIONS.find((item) => item.id === level)?.label ?? "Lycée / Bac de français";
}

export function flashcardCategoryLabel(category: string): string {
  return FLASHCARD_CATEGORY_LABELS[category] ?? category;
}

export function formatSm2Interval(intervalDays: number): string {
  if (intervalDays <= 0) return "Nouvelle";
  if (intervalDays === 1) return "Demain (1 j)";
  if (intervalDays < 30) return `Dans ${intervalDays} j`;
  const months = Math.round(intervalDays / 30);
  return `Dans ${months} mois`;
}

export function computeFlashcardStats(cards: readonly BookFlashcard[]): {
  total: number;
  due: number;
  mastered: number;
  masteryPct: number;
} {
  const total = cards.length;
  if (total === 0) {
    return { total: 0, due: 0, mastered: 0, masteryPct: 0 };
  }
  let due = 0;
  let mastered = 0;
  for (const card of cards) {
    if (card.is_due) due += 1;
    if (card.repetitions >= 2 && card.interval_days >= 6) mastered += 1;
  }
  return {
    total,
    due,
    mastered,
    masteryPct: Math.round((mastered / total) * 100),
  };
}

export function sortFlashcardsForReview(
  cards: readonly BookFlashcard[],
  options: { onlyDue?: boolean; category?: string } = {},
): BookFlashcard[] {
  const filtered = cards.filter((card) => {
    if (options.onlyDue && !card.is_due) return false;
    if (options.category && options.category !== "all" && card.category !== options.category) {
      return false;
    }
    return true;
  });
  return [...filtered].sort((a, b) => {
    if (a.is_due !== b.is_due) return a.is_due ? -1 : 1;
    return a.repetitions - b.repetitions || a.interval_days - b.interval_days;
  });
}

export function formatEpistemicTag(basis: string, sourceRef?: string): string {
  const ref = (sourceRef || "").trim();
  if (basis === "sourced") {
    return ref ? `[Sourcé : ${ref}]` : "[Sourcé]";
  }
  if (basis === "mixed") {
    return ref ? `[Sourcé + Interprété : ${ref}]` : "[Sourcé + Interprété]";
  }
  return "[Interprété]";
}

export function buildFlashcardFromQuizQuestion(
  bookTitle: string,
  question: BookQuizQuestion,
): { front: string; back: string; hint: string; category: string } {
  const cleanTitle = bookTitle.trim();
  const rawQuestion = question.question.trim();
  const mentionsBook =
    cleanTitle.length > 0 && rawQuestion.toLowerCase().includes(cleanTitle.toLowerCase());
  const front = mentionsBook || !cleanTitle ? rawQuestion : `Dans « ${cleanTitle} » : ${rawQuestion}`;
  const correctOption = question.options[question.correct_index] ?? "";
  const explanation = (question.explanation || "").trim();
  const back = explanation ? `${correctOption}\n\n${explanation}` : correctOption;
  return {
    front: front.slice(0, 2000),
    back: back.slice(0, 3000),
    hint: (question.hint || "").trim().slice(0, 500),
    category: (question.category || "lecture_comprehension").slice(0, 48),
  };
}

export function buildBookSheetMarkdownExport(sheet: BookSheetDetail): string {
  const lines: string[] = [];
  lines.push(`# ${sheet.title}`);
  const purpose = sheet.purpose_and_takeaways;
  if (
    purpose &&
    (purpose.why_author_wrote?.text ||
      purpose.moral_and_message?.text ||
      purpose.what_it_brings?.text ||
      (purpose.key_takeaways && purpose.key_takeaways.length > 0))
  ) {
    lines.push("");
    lines.push("## Pourquoi ce livre ? Intention, morale & essentiel à retenir");
    if (purpose.why_author_wrote?.text) {
      lines.push(
        `- **Intention de l'auteur** ${formatEpistemicTag(purpose.why_author_wrote.basis, purpose.why_author_wrote.source_ref)} : ${purpose.why_author_wrote.text}`,
      );
    }
    if (purpose.moral_and_message?.text) {
      lines.push(
        `- **Morale & message** ${formatEpistemicTag(purpose.moral_and_message.basis, purpose.moral_and_message.source_ref)} : ${purpose.moral_and_message.text}`,
      );
    }
    if (purpose.what_it_brings?.text) {
      lines.push(
        `- **Ce qu'apporte ce livre** ${formatEpistemicTag(purpose.what_it_brings.basis, purpose.what_it_brings.source_ref)} : ${purpose.what_it_brings.text}`,
      );
    }
    if (purpose.key_takeaways?.length) {
      lines.push("");
      lines.push("### Essentiel à retenir");
      for (const item of purpose.key_takeaways) {
        const heading = item.title ? `**${item.title}** — ` : "";
        lines.push(`- ${heading}${item.point} ${formatEpistemicTag(item.basis, item.source_ref)}`);
      }
    }
    if (purpose.sources_honesty_note) {
      lines.push("");
      lines.push(`> *Note sources : ${purpose.sources_honesty_note}*`);
    }
  }
  const meta = [
    sheet.author && `**Auteur** : ${sheet.author}`,
    sheet.publication_year && `**Parution** : ${sheet.publication_year}`,
    sheet.genre && `**Genre** : ${sheet.genre}`,
    sheet.literary_movement && `**Mouvement** : ${sheet.literary_movement}`,
    `**Niveau** : ${studyLevelLabel(sheet.study_level)}`,
    sheet.rating ? `**Ma note** : ${sheet.rating}/5` : "",
  ].filter(Boolean);
  if (meta.length) {
    lines.push("", meta.join(" · "));
  }

  lines.push("", "## 1. Résumé");
  if (sheet.summary.overview) {
    lines.push("", sheet.summary.overview);
  }
  if (sheet.summary.mode === "chapters" && sheet.summary.chapters.length > 0) {
    for (const ch of sheet.summary.chapters) {
      const {
        number,
        title,
        summary,
        key_events: events,
        characters_present: chars,
        places,
        key_stakes: stakes,
        key_quote: quote,
      } = ch;
      lines.push("", `### ${number} — ${title}`, summary);
      if (chars && chars.length > 0) lines.push(`- **Personnages présents** : ${chars.join(", ")}`);
      if (places && places.length > 0) lines.push(`- **Lieux** : ${places.join(", ")}`);
      if (events && events.length > 0) {
        lines.push("- **Scènes & événements clés** :");
        for (const ev of events) lines.push(`  - ${ev}`);
      }
      if (stakes) lines.push(`- **Enjeux** : ${stakes}`);
      if (quote) lines.push(`- **Citation** : ${quote}`);
    }
  } else if (sheet.summary.pages.length > 0) {
    for (const pg of sheet.summary.pages) {
      lines.push("", `### Page ${pg.page_number} — ${pg.heading}`, pg.content);
    }
  }

  if (sheet.characters.length > 0) {
    lines.push("", "## 2. Personnages clés");
    for (const ch of sheet.characters) {
      const { name, role, portrait, evolution, relationships, key_quote: quote } = ch;
      lines.push("", `### ${name} (${role})`);
      if (portrait) lines.push(`- **Portrait** : ${portrait}`);
      if (evolution) lines.push(`- **Évolution** : ${evolution}`);
      if (relationships) lines.push(`- **Relations** : ${relationships}`);
      if (quote) lines.push(`- **Citation** : ${quote}`);
    }
  }

  if (sheet.places.length > 0) {
    lines.push("", "## 3. Lieux clés");
    for (const pl of sheet.places) {
      const { name, description, symbolism, key_scenes: scenes } = pl;
      lines.push("", `### ${name}`);
      if (description) lines.push(`- **Description** : ${description}`);
      if (symbolism) lines.push(`- **Symbolique** : ${symbolism}`);
      if (scenes) lines.push(`- **Scènes majeures** : ${scenes}`);
    }
  }

  if (sheet.plots.main_plot || sheet.plots.narrative_arc.length > 0) {
    lines.push("", "## 4. Intrigues & Structure");
    if (sheet.plots.main_plot) lines.push("", sheet.plots.main_plot);
    for (const st of sheet.plots.narrative_arc) {
      lines.push(`- **${st.stage}** : ${st.detail}`);
    }
    for (const sub of sheet.plots.subplots) {
      lines.push(`- *Sous-intrigue — ${sub.title}* : ${sub.summary}`);
    }
  }

  if (sheet.critiques.historical_reception || sheet.critiques.modern_analysis) {
    lines.push("", "## 5. Critiques & Réception");
    if (sheet.critiques.historical_reception) {
      lines.push("", `**Réception historique** : ${sheet.critiques.historical_reception}`);
    }
    if (sheet.critiques.modern_analysis) {
      lines.push("", `**Analyse moderne** : ${sheet.critiques.modern_analysis}`);
    }
    for (const s of sheet.critiques.strengths) lines.push(`- + ${s}`);
    for (const d of sheet.critiques.debates_and_limits) lines.push(`- ± ${d}`);
  }

  const {
    author_profile: authorProfile,
    historical_context: histCtx,
    historical_facts: histFacts,
    style_overview: styleOverview,
    themes,
    essay_topics: essayTopics,
    key_quotes: quotes,
  } = sheet.french_studies;
  if (
    authorProfile ||
    histCtx ||
    (histFacts && histFacts.length > 0) ||
    styleOverview ||
    themes.length > 0
  ) {
    lines.push("", "## 6. Auteur, Faits historiques, Style & Études de Français");
    if (authorProfile) {
      lines.push("", "### L'auteur");
      if (authorProfile.bio_summary) lines.push(authorProfile.bio_summary);
      if (authorProfile.dates_and_background) {
        lines.push(`- **Époque & parcours** : ${authorProfile.dates_and_background}`);
      }
      if (authorProfile.literary_position) {
        lines.push(`- **Place littéraire** : ${authorProfile.literary_position}`);
      }
      if (authorProfile.link_to_book) {
        lines.push(`- **Lien avec ce livre** : ${authorProfile.link_to_book}`);
      }
      if (authorProfile.other_key_works?.length) {
        lines.push(`- **Autres œuvres majeures** : ${authorProfile.other_key_works.join(" · ")}`);
      }
    }
    if (histCtx) {
      lines.push("", "### Contexte & faits historiques", "", histCtx);
    }
    if (histFacts && histFacts.length > 0) {
      if (!histCtx) lines.push("", "### Faits historiques clés");
      for (const f of histFacts) {
        const period = f.date_or_period ? `**${f.date_or_period}** — ` : "";
        lines.push(`- ${period}**${f.event}** : ${f.explanation}${f.link_to_book ? ` *(${f.link_to_book})*` : ""}`);
      }
    }
    if (styleOverview) {
      lines.push("", "### Style & écriture", "", styleOverview);
    }
    if (themes.length > 0) {
      lines.push("", "### Thèmes majeurs");
      for (const th of themes) lines.push(`- ${th}`);
    }
    if (essayTopics.length > 0) {
      lines.push("", "### Problématiques types");
      for (const topic of essayTopics) {
        lines.push(`- **${topic.question}**`);
        for (const axe of topic.axes) lines.push(`  - ${axe}`);
      }
    }
    if (quotes.length > 0) {
      lines.push("", "### Citations clés");
      for (const q of quotes) {
        lines.push(`- ${q.quote} *(${q.context})* — ${q.analysis}`);
      }
    }
  }

  if (sheet.personal_notes.trim()) {
    lines.push("", "## 7. Mes Notes Personnelles", "", sheet.personal_notes.trim());
  }

  if (sheet.sources.length > 0) {
    lines.push("", "## Sources SearXNG");
    for (const src of sheet.sources) {
      lines.push(`- [${src.title}](${src.url}) (${src.domain})`);
    }
  }

  return lines.join("\n").trim() + "\n";
}
