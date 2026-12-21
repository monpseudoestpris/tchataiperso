# Migration `google/gemini-4-hydrogen` → `google/gemini-helium`

**Date** : 2026-12-19  
**Statut** : TERMINÉ

## Spec Delta (ADDED / MODIFIED)

### ADDED
- Alias rétro-compatible transparent dans `backend/app/google_cloud.py` (`normalize_google_model_id`) : `gemini-4-hydrogen` (et `google/gemini-4-hydrogen`, `publishers/google/models/gemini-4-hydrogen`, `models/gemini-4-hydrogen`) est normalisé en `gemini-helium` **sauf** si une surcharge explicite existe dans `GOOGLE_CLOUD_MODEL_MAP`.
- Prise en charge complète de `gemini-helium` dans les détections de capacités Gemini 4 :
  - `google_cloud.py` : `_is_mandatory_reasoning_gemini`, `thinkingLevel` (native payload), `_google_chat_fallback_targets` (`global` + `-preview`).
  - `flashback/ai/clair_adapter.py` : fallback et `thinkingLevel`.
  - `presentation_studio.py` : détection des modèles texte Gemini prioritaires.
  - `frontend/components/reasoning-effort-control.tsx` : activation du sélecteur `reasoning_effort` sur `gemini-helium`.

### MODIFIED
- Remplacement de `google/gemini-4-hydrogen` par `google/gemini-helium` (libellé `Google: Gemini Helium (Google Cloud)`, nom court `Helium`) dans :
  - Catalogue et défauts backend (`config.py`, `model_profiles.py`).
  - Modules métier backend (`finance_dossier.py`, `finance_experts.py`, `finance_portfolio_ai_agent.py`, `finance_portfolio_strategist.py`, `finance_slides.py`, `brain_triage.py`, `brain_html_export.py`, `brain_crystallize.py`, `brain_knowledge.py`, `brain_srs.py`, `courses_router_ai.py`, `multi_agent.py`, `flashback/*`, `routers/{brain,hermes,images,skills}.py`).
  - Frontend (`model-favorites.ts`, `arena-models-utils.ts`, `reasoning-effort-control.tsx`, composants Brain / Finance / Arena / Multi-Agent / Skills / Images / VisualDoc / Flashback).
  - Configuration d'exemple & Docker (`compose.yaml`, `.env.example`).
  - Tests backend & frontend, `specs/`, `GLOSSARY.md`, `docs/adr/0013-*`.
- Conservation d'un alias Python `_resolve_gemini_hydrogen_model = _resolve_gemini_helium_model` dans `finance_dossier.py` pour ne casser aucun import externe/test.

## Critères d'acceptation
1. Zéro référence modèle résiduelle à `gemini-4-hydrogen` hors alias rétro-compatible et tests dédiés à cet alias (les tags boursiers `"HYDROGEN"` Air Liquide restent intacts).
2. `normalize_google_model_id("google/gemini-4-hydrogen")` retourne `"gemini-helium"` (et respecte `google_cloud_model_map` si défini).
3. `gemini-helium` bénéficie de `thinkingLevel`, `_is_mandatory_reasoning_gemini`, fallback `global`/`-preview` et contrôle UI `reasoning_effort`.
4. Tests backend (`pytest` ciblé sur toutes les suites touchées), frontend (`npm run typecheck`, `npm run lint`, `npm test`) 100 % verts.
