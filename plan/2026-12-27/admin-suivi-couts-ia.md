# Plan — Zone Admin « Consommation & Coûts IA »

- **Créé le** : 2026-12-27
- **Statut** : TERMINÉ

## 1. Demande & Objectif Vérifiable
Fournir à l'administrateur une **Zone Admin** dédiée permettant de visualiser chaque jour tous les appels IA effectués, le modèle, le fournisseur, le composant/studio, l'utilisateur, les tokens et le **coût estimé en € EUR** (avec équivalent USD), ainsi qu'un encart résumé des appels EODHD (Finance) du jour, avec filtres multi-critères, tris par colonne, graphique quotidien interactif et export CSV.

## 2. Décisions Validées (One-Way Doors)
1. **Persistance** : nouvelle table `ai_usage_events` en base principale PostgreSQL / SQLite via migration Alembic `0063_add_ai_usage_events.py` + `Base.metadata.create_all` dans `db_bootstrap.py`. Date de regroupement `day` (`YYYY-MM-DD`) en fuseau `Europe/Paris`.
2. **Devise** : affichage principal en **`€ EUR`** (taux configurable à chaud dans `ai_models.yaml`, défaut `usd_to_eur: 0.92`, coût USD également stocké et exposé).
3. **Périmètre complet** : 100 % des appels IA (LLM, Stream, Images, OCR, Audio/TTS/STT, Musique, Embeddings, Decision 2, Deep Research, Workers de fond) + encart résumé local EODHD du jour (0 appel réseau).
4. **Tarification ajustable à chaud** : grille interne `ai_pricing.py` + surcharge optionnelle `pricing:` dans `ai_models.yaml` + cache OpenRouter.
5. **Accès UI & API** : routes `/api/admin/usage/*` strictement `require_admin` (`401`/`403`) ; enrichissement de `AdminPanel` en Zone Admin large à 2 onglets (`Consommation & Coûts IA` · `Utilisateurs & Invitations`).

## 3. Deltas de Spécification (`specs/01-auth-users-system.md`)

### ADDED
- **Table `ai_usage_events` (`AiUsageEvent`, migration `0063`)** : journalise de façon non-bloquante chaque appel IA externe (`day` Europe/Paris, `user_id`, `component`, `operation`, `provider`, `call_kind`, `model`, `ai_tier`, `input_tokens`, `output_tokens`, `thinking_tokens`, `cached_tokens`, `unit_count`, `estimated_cost_usd`, `pricing_source`, `status`, `http_status`, `latency_ms`). Désactivé en `DEMO_MODE=true`.
- **Tarification à chaud (`ai_pricing.py` + `ai_models.yaml`)** : calcule le coût estimé en USD puis EUR (`usd_to_eur`, défaut `0.92`) à partir de la section optionnelle `pricing:` de `ai_models.yaml`, de la grille interne Vertex/Ideogram/Mistral/ElevenLabs et du cache OpenRouter.
- **API Admin Usage (`routers/admin_usage.py`, `require_admin`)** :
  - `GET /api/admin/usage/summary` : totaux KPI, `by_day`, `by_component`, `by_model`, `by_provider`, `by_user`, facettes `filters`, taux `usd_to_eur` et encart local `eodhd_today`.
  - `GET /api/admin/usage/events` : journal paginé (`limit <= 200`), filtrable et triable par liste blanche.
  - `GET /api/admin/usage/export.csv` : export CSV UTF-8 sécurisé (anti-injection formule `=+-@`).

## 4. Découpage & Suivi des Tranches
- [x] **T1** — Modèle DB `AiUsageEvent`, migration `0063`, `ai_models_config.py`, `ai_pricing.py`, `ai_usage.py`
  `[One-Way] · [Runtime] · [~480 lines / 6 files] · [Seams checked: Yes]`
- [x] **T2a** — Interception centrale HTTP (`main.py`, `deps.py`) + LLM, Stream & Images Google (`google_cloud.py`)
  `[Two-Way] · [Runtime] · [~220 lines / 4 files] · [Seams checked: Yes]`
- [x] **T2b** — Interception Médias, OCR, Audio, Embeddings, Deep Research & Workers de fond
  `[Two-Way] · [Runtime] · [~140 lines / 6 files] · [Seams checked: Yes]`
- [x] **T3** — Routeur API `/api/admin/usage/*` + tests backend complets (`test_ai_usage.py`)
  `[One-Way] · [Runtime] · [~320 lines / 3 files] · [Seams checked: Yes]`
- [x] **T4** — Interface Zone Admin (`AdminPanel` + `AdminUsageDashboard` + `admin-usage-api.ts`) + tests Node + validation & specs
  `[Two-Way] · [Runtime] · [~520 lines / 5 files] · [Seams checked: Yes]`

## 5. Journal de Preuves
- Backend : `cd backend && .venv/bin/python -m pytest tests/test_ai_usage.py tests/test_ai_tier.py tests/test_vertex_default_migration.py -q` -> `18 passed`.
- Frontend : `cd frontend && node --test tests/admin-usage-api.test.mjs && npx eslint --max-warnings 0 lib/admin-usage-api.ts components/admin-usage-dashboard.tsx components/admin-panel.tsx && npm run typecheck` -> `3/3 pass`, `0` erreur/warning ESLint, `0` erreur TypeScript.

## 6. Prochaine Tranche
Aucune — plan terminé et fusionné dans `specs/01-auth-users-system.md`.
