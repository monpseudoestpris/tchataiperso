/**
 * Helpers locaux 100 % déterministes (sans IA) pour le Studio Cours en Mode Hors-Ligne :
 * - Rejeu illimité d'un set de Quiz déjà généré (avec mélange optionnel des questions et des choix QCM).
 * - Création et édition manuelles de flashcards FSRS (`POST /themes/{id}/flashcards/custom` et `PATCH /flashcards/{id}`).
 */

import { api } from "@/lib/api-client";

export interface ReplayableQuizQuestion {
  id: string;
  choices: string[];
  correct_answer: string;
}

export interface ReplayQuizOptions {
  shuffleQuestions?: boolean;
  shuffleChoices?: boolean;
  rng?: () => number;
}

function fisherYatesShuffle<T>(items: readonly T[], rng: () => number): T[] {
  const copy = [...items];
  for (let i = copy.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rng() * (i + 1));
    const clampedJ = Math.max(0, Math.min(i, j));
    const tmp = copy[i];
    copy[i] = copy[clampedJ];
    copy[clampedJ] = tmp;
  }
  return copy;
}

/**
 * Prépare un nouveau passage sur un set de quiz existant sans toucher à `correct_answer`
 * (le backend corrige par égalité sur le texte exact du choix sélectionné).
 */
export function replayQuizQuestions<T extends ReplayableQuizQuestion>(
  questions: readonly T[],
  options: ReplayQuizOptions = {},
): T[] {
  const rng = options.rng ?? Math.random;
  const base = options.shuffleQuestions ? fisherYatesShuffle(questions, rng) : [...questions];
  return base.map((q) => ({
    ...q,
    choices:
      options.shuffleChoices && Array.isArray(q.choices) && q.choices.length > 1
        ? fisherYatesShuffle(q.choices, rng)
        : [...q.choices],
  }));
}

export interface ManualFlashcardResponse<TCard> {
  card: TCard;
}

export async function createCustomFlashcard<TCard>(
  themeId: string,
  payload: {
    front_markdown: string;
    back_markdown: string;
    difficulty_tier?: "easy" | "medium" | "hard";
    set_id?: string | null;
  },
): Promise<TCard> {
  const res = await api<ManualFlashcardResponse<TCard>>(
    `/flashback/workshops/themes/${encodeURIComponent(themeId)}/flashcards/custom`,
    {
      method: "POST",
      body: JSON.stringify(payload),
    },
  );
  return res.card;
}

export async function updateCustomFlashcard<TCard>(
  flashcardId: string,
  payload: {
    front_markdown: string;
    back_markdown: string;
  },
): Promise<TCard> {
  const res = await api<ManualFlashcardResponse<TCard>>(
    `/flashback/workshops/flashcards/${encodeURIComponent(flashcardId)}`,
    {
      method: "PATCH",
      body: JSON.stringify(payload),
    },
  );
  return res.card;
}
