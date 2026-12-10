# HANDOFF — État de Session

## 1. Aperçu du Projet
Application full-stack **clAIr** (`backend/` FastAPI + PostgreSQL 17 + SQLite `finance_warehouse.db` + Vault Markdown/Git `brain_data`, `frontend/` Next.js + TradingView Lightweight Charts v5, `clair-searxng`, `clair-hermes`). Couvre tchat IA multi-fournisseurs (Vertex/OpenRouter/Démo), Arène de Réflexion, module Finance (~30 276 symboles, 31 scores Uncle Stock, 13 valorisations intrinsèques, portefeuilles, backtest PIT `vectorbt`), Deuxième Cerveau (Brain), Studios d'apprentissage (Cours, Langues, Code) et Studios créatifs/médias.

## 2. Santé de Référence
- **Tests backend vérifiés** : `151 passed` sur les suites touchées (`test_family`, `test_api_keys_routes`, `test_finance*`, `test_visual_documents`, `test_presentations_api`, `test_sounds`, `test_shutdown`, `test_brain*`, `test_arena*`, `test_pages*`), 0 échec.
- **Frontend** : `npx tsc --noEmit` 0 erreur, `npx eslint` 0 erreur sur les proxies modifiés, `node --test tests/arena.test.mjs tests/security-and-ux-audit.test.mjs` (`12/12 pass`).
- **Docker & Schémas** : 5 services (`clair-api`, `clair-web`, `clair-db`, `clair-hermes`, `clair-searxng`) ; `METRICS_SCHEMA_VERSION = 13`, `ANNUAL_COMPUTED_SCHEMA_VERSION = 4`.
- **Spécifications** : `specs/00-architecture.md` à `specs/09-hermes-mcp-integrations.md` initialisés et synchronisés avec les correctifs.

## 3. Plan Actif
Aucun (plan [fix-graphe-valorisations-ttm-splits.md](file:///home/chabert/Projets/tchataiperso/plan/2026-12-10/fix-graphe-valorisations-ttm-splits.md) **TERMINÉ**).

## 4. Travaux Ponctuels Récents
- **Finance · Alignement Graphique Valorisations Intrinsèques, TTM & Splits (`v4`)** ([fix-graphe-valorisations-ttm-splits.md](file:///home/chabert/Projets/tchataiperso/plan/2026-12-10/fix-graphe-valorisations-ttm-splits.md)) : module Sprout `finance_annual_ttm.py` ajoutant le palier `TTM` courant sur `GET /api/finance/annual-history` (parité centime avec Dossier/Screener), la normalisation des splits/attributions gratuites non retraités (ex. `AI.PA` `11:10` 2024 & 2026, sans double-ajustement `NVDA.US`), l'ancrage `ref_price` post-clôture (`>= period_date + 90 j`), l'invalidation du cache quand `fundamentals_updated_at > computed_at`, la transmission PIT de `bars`/`minority_interest`/`country_iso3`, et l'alignement frontend `TTM YYYY TQ` + bornes `MoS` `[-900 %, +99.9 %]` (`44 passed` backend, `8/8` tests frontend).
- **Sécurité, Quotas, CSP & Arrêt Propre (`T1`–`T5`)** ([remediation-zones-ombre.md](file:///home/chabert/Projets/tchataiperso/plan/2026-12-10/remediation-zones-ombre.md)) : helper `resolve_cookie_secure` sur `login`/`logout`/`family/switch`, révocation de l'`AuthSession` précédente au `family/switch`, plafond `MAX_FAMILY_MEMBERS` (12) sur `family/link`, `require_admin` sur les 9 routes de mutation warehouse/EODHD Finance, auto-resync PG → SQLite du miroir watchlists, `frame-ancestors 'self'` sur `/presentations/{id}/html`, `PUBLIC_PAGE_SANDBOX_CSP`, contrôle magic-bytes + `CSP: sandbox` sur les fichiers complémentaires `visual_docs`, `.with_for_update()` sur suppression sons, alignement quotas Jarvis (`16 MiB` multipart / `15 Mo`) et Brain (`40 MiB`), drainage `arena_jobs` + `brain_jobs` + checkpoint WAL `brain_index.db` dans `prepare-shutdown`, affinité event-loop `_WAKE_EVENT` Brain, et déduplication DDL SQLite (`brain_views`, `brain_zoom_cache`).
- **Specs · Bootstrap brownfield `specs/`** : création des 10 spécifications déclaratives (`specs/00` à `specs/09`, < 70 lignes chacune).
- **Finance · Backtest PIT valorisations/scores & AST hybride** ([backtest-valorisations-scores-ast.md](file:///home/chabert/Projets/tchataiperso/plan/2026-12-10/backtest-valorisations-scores-ast.md)) et **Graphiques fondamentaux/valorisations/scores** ([graphes-valorisations-et-scores.md](file:///home/chabert/Projets/tchataiperso/plan/2026-12-09/graphes-valorisations-et-scores.md)).
- **Tchat & Arène** : épinglage conversations (`0046`), mode Discussion Plein Écran, signalement coupures `RECITATION`/`length`, multi-verdicts (`0045`), intervenants dynamiques et pré-analyse OCR+Vision des images.

## 5. Risques & Blocages Connus (Dettes structurelles hors périmètre hotfix)
- **Dette d'architecture (chantiers `safe-refactor` dédiés si souhaités)** : monolithes > 1 500 L (`providers.py`, `finance_warehouse.py`, `routers/finance.py`, `finance_dossier.py`, `routers/messages.py`, `hermes_agent.py`, `routers/brain.py`, `dynamic_component_engine.py`, `blog.py`, `routers/courses.py`) ; `db_bootstrap.py` conserve ~320 L de DDL impératif en parallèle d'Alembic ; cohabitation dual-write + routes SSE sync/async dans l'Arène ; singletons RAM mono-processus (documentés comme invariant mono-worker dans `specs/00-architecture.md`).
- **Finance** : `backfill_annual_computed_fast (v3)` interrompu antérieurement (calcul lazy actif, non bloquant) ; différence méthodologique mineure connue sur `Financial Health` local vs pénalité extrême Uncle Stock (`Altman Z < 1.8`).

## 6. Prochaine Action Immédiate
Prêt pour la prochaine demande utilisateur (nouvelle fonctionnalité en mode Spec-First, découpage ciblé d'un monolithe via `/plan`, ou commit Git si demandé).
