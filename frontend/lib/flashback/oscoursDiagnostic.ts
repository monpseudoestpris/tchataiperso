import type { OscoursEntryMode } from "./oscoursApi";

export type OscoursDiagnosticLevel = "base" | "concept" | "application" | "nuance";

export interface OscoursDiagnosticQuestion {
  id: string;
  level: OscoursDiagnosticLevel;
  concept_tag: string;
  question: string;
  choices: string[];
  correct_index: number;
  explanation: string;
}

export interface OscoursDiagnosticQuizDto {
  theme_id: string;
  target_topic: string;
  questions: OscoursDiagnosticQuestion[];
  model_id: string;
}

export type OscoursDiagnosticAnswer = number | "dont_know";

export type OscoursDiagnosticVerdict = "all_good" | "partial" | "from_scratch";

export interface OscoursDiagnosticMissedItem {
  question: string;
  concept_tag: string;
  reason: "wrong" | "dont_know";
  correct_choice: string;
  explanation: string;
}

export interface OscoursDiagnosticEvaluation {
  verdict: OscoursDiagnosticVerdict;
  score: number;
  total: number;
  dontKnowCount: number;
  ratio: number;
  headline: string;
  subtitle: string;
  masteredConcepts: string[];
  weakConcepts: string[];
  missedQuestions: OscoursDiagnosticMissedItem[];
  recommendedEntryMode: OscoursEntryMode;
  recommendedTopic: string;
}

export const DIAGNOSTIC_LEVEL_LABELS: Record<OscoursDiagnosticLevel, string> = {
  base: "1 · Base",
  concept: "2 · Concept clé",
  application: "3 · Mini-application",
  nuance: "4 · Piège classique",
};

function pushUnique(target: string[], raw: string): void {
  const cleaned = raw.trim();
  if (!cleaned) {
    return;
  }
  const norm = cleaned.toLowerCase();
  if (!target.some((item) => item.toLowerCase() === norm)) {
    target.push(cleaned);
  }
}

/**
 * Évalue de façon déterministe le mini-quiz diagnostic d'entrée d'Oscours.
 * Retourne un verdict en 3 paliers (all_good / partial / from_scratch) et les notions acquises vs à revoir.
 */
export function evaluateOscoursDiagnostic(
  questions: OscoursDiagnosticQuestion[],
  answers: Record<string, OscoursDiagnosticAnswer>,
  fallbackTopic = "",
): OscoursDiagnosticEvaluation {
  const total = questions.length;
  let score = 0;
  let dontKnowCount = 0;
  const masteredConcepts: string[] = [];
  const weakConcepts: string[] = [];
  const missedQuestions: OscoursDiagnosticMissedItem[] = [];

  for (const q of questions) {
    const ans = answers[q.id];
    if (typeof ans === "number" && ans === q.correct_index) {
      score += 1;
      pushUnique(masteredConcepts, q.concept_tag);
    } else {
      const isDontKnow = ans === "dont_know" || ans === undefined;
      if (isDontKnow) {
        dontKnowCount += 1;
      }
      pushUnique(weakConcepts, q.concept_tag);
      missedQuestions.push({
        question: q.question,
        concept_tag: q.concept_tag,
        reason: isDontKnow ? "dont_know" : "wrong",
        correct_choice: q.choices[q.correct_index] ?? "",
        explanation: q.explanation,
      });
    }
  }

  const ratio = total > 0 ? score / total : 0;
  let verdict: OscoursDiagnosticVerdict;
  if (total > 0 && ratio >= 0.75 && dontKnowCount === 0) {
    verdict = "all_good";
  } else if (total > 0 && ratio >= 0.4) {
    verdict = "partial";
  } else {
    verdict = "from_scratch";
  }

  let headline: string;
  let subtitle: string;
  let recommendedEntryMode: OscoursEntryMode;

  if (verdict === "all_good") {
    headline = "Bonne nouvelle : en fait, ça va !";
    subtitle =
      score === total
        ? "Tu as tout bon : tu maîtrises déjà les bases de ce chapitre. Pas besoin de tout reprendre de zéro !"
        : "Tu as déjà bien saisi l'essentiel ! Il ne reste qu'un tout petit point à affiner si tu le souhaites.";
    recommendedEntryMode = weakConcepts.length > 0 ? "specific_concept" : "course_ok_exos_hard";
  } else if (verdict === "partial") {
    headline = "Tu as déjà des bases ! Quelques points précis à débloquer";
    subtitle =
      "Tu n'as pas du tout « rien compris » : on a repéré exactement ce qui coince pour cibler ton parcours Déclic.";
    recommendedEntryMode = weakConcepts.length > 0 ? "specific_concept" : "from_scratch";
  } else {
    headline = "Pas de panique : on reprend tout calmement de zéro";
    subtitle =
      "C'est exactement pour ça qu'Oscours existe ! On va reconstruire les bases en 4 petites images simples, sans jargon.";
    recommendedEntryMode = "from_scratch";
  }

  const recommendedTopic =
    weakConcepts.length > 0
      ? weakConcepts.slice(0, 3).join(", ")
      : fallbackTopic.trim();

  return {
    verdict,
    score,
    total,
    dontKnowCount,
    ratio,
    headline,
    subtitle,
    masteredConcepts,
    weakConcepts,
    missedQuestions,
    recommendedEntryMode,
    recommendedTopic,
  };
}

export function buildDiagnosticSourceContext(
  evaluation: OscoursDiagnosticEvaluation,
): Record<string, unknown> {
  return {
    diagnostic_verdict: evaluation.verdict,
    score: evaluation.score,
    total: evaluation.total,
    dont_know_count: evaluation.dontKnowCount,
    mastered_concepts: evaluation.masteredConcepts,
    weak_concepts: evaluation.weakConcepts,
    missed_questions: evaluation.missedQuestions.map((item) => ({
      concept_tag: item.concept_tag,
      question: item.question,
      reason: item.reason,
    })),
  };
}

export async function generateOscoursDiagnosticQuiz(
  themeId: string,
  targetTopic = "",
  signal?: AbortSignal,
): Promise<OscoursDiagnosticQuizDto> {
  const resp = await fetch(
    `/api/flashback/oscours/themes/${encodeURIComponent(themeId)}/diagnostic-quiz`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ target_topic: targetTopic.trim().slice(0, 500) }),
      signal,
    },
  );
  if (!resp.ok) {
    let detail = `Impossible de générer le mini-quiz diagnostic (HTTP ${resp.status})`;
    try {
      const body = (await resp.json()) as { detail?: string };
      if (typeof body.detail === "string" && body.detail.trim()) {
        detail = body.detail.trim();
      }
    } catch {
      // Ignore non-JSON error payloads
    }
    throw new Error(detail);
  }
  return (await resp.json()) as OscoursDiagnosticQuizDto;
}
