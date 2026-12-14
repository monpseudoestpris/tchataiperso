/** Forme minimale d'une question nécessaire au calcul de série. */
export interface StreakQuestion {
  id: string;
  correct_answer: string;
}

/** Série de bonnes réponses consécutives, dans l'ordre des questions répondues. */
export function computeCorrectStreak(questions: readonly StreakQuestion[], answers: Record<string, string>): number {
  let streak = 0;
  for (const q of questions) {
    const given = answers[q.id];
    if (!given) {
      continue;
    }
    streak = given === q.correct_answer ? streak + 1 : 0;
  }
  return streak;
}
