export interface MethodoCardDto {
  id: string;
  category: string;
  question: string;
  reflex: string;
  steps: string[];
  formula_or_rule: string;
  pitfall: string;
  mini_example: string;
  is_custom?: boolean;
}

export interface MethodoCardsResponseDto {
  theme_id: string;
  model_id: string;
  cards: MethodoCardDto[];
  cached: boolean;
}

async function parseJsonOrThrow<T>(resp: Response): Promise<T> {
  if (!resp.ok) {
    let msg = `Erreur HTTP ${resp.status}`;
    try {
      const data = (await resp.json()) as { detail?: string };
      if (data?.detail) msg = data.detail;
    } catch {
      // ignore
    }
    throw new Error(msg);
  }
  return (await resp.json()) as T;
}

export async function fetchThemeMethodoCards(themeId: string): Promise<MethodoCardsResponseDto> {
  const resp = await fetch(`/api/flashback/workshops/themes/${encodeURIComponent(themeId)}/methodo`, {
    credentials: "include",
  });
  return parseJsonOrThrow<MethodoCardsResponseDto>(resp);
}

export async function generateThemeMethodoCards(
  themeId: string,
  payload: { difficulty_level: number; force_refresh?: boolean },
): Promise<MethodoCardsResponseDto> {
  const resp = await fetch(
    `/api/flashback/workshops/themes/${encodeURIComponent(themeId)}/methodo/generate`,
    {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        difficulty_level: payload.difficulty_level,
        force_refresh: Boolean(payload.force_refresh),
      }),
    },
  );
  return parseJsonOrThrow<MethodoCardsResponseDto>(resp);
}

export async function addCustomMethodoCard(
  themeId: string,
  payload: {
    question: string;
    reflex: string;
    category?: string;
    steps?: string[];
    formula_or_rule?: string;
    pitfall?: string;
    mini_example?: string;
  },
): Promise<MethodoCardsResponseDto> {
  const resp = await fetch(
    `/api/flashback/workshops/themes/${encodeURIComponent(themeId)}/methodo/custom`,
    {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    },
  );
  return parseJsonOrThrow<MethodoCardsResponseDto>(resp);
}

export async function deleteMethodoCard(
  themeId: string,
  cardId: string,
): Promise<MethodoCardsResponseDto> {
  const resp = await fetch(
    `/api/flashback/workshops/themes/${encodeURIComponent(themeId)}/methodo/${encodeURIComponent(cardId)}`,
    {
      method: "DELETE",
      credentials: "include",
    },
  );
  return parseJsonOrThrow<MethodoCardsResponseDto>(resp);
}

export async function exportMethodoToFlashcards(
  themeId: string,
  cardIds?: string[],
): Promise<{ created_count: number; skipped_count: number }> {
  const resp = await fetch(
    `/api/flashback/workshops/themes/${encodeURIComponent(themeId)}/methodo/to-flashcards`,
    {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(cardIds ? { card_ids: cardIds } : {}),
    },
  );
  return parseJsonOrThrow<{ created_count: number; skipped_count: number }>(resp);
}
