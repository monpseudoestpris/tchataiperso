# Plan — Remédiation des Zones d'Ombre (Sécurité, Quotas, CSP & Arrêt Propre)

- **Créé le** : 2026-12-10
- **Statut** : TERMINÉ (toutes les tranches `T1` à `T5` implémentées et vérifiées le 2026-12-10)

## 1. Demande & Objectif Vérifiable

Corriger de manière chirurgicale les zones d'ombre et incohérences fonctionnelles/sécurité détectées lors du bootstrap brownfield de `specs/`, en mode **Spec-First** (`specs/` → tests → code) :
1. **Auth, Cookies HTTPS & Famille** : cohérence du flag `Secure` derrière reverse-proxy (`X-Forwarded-Proto`), révocation de l'ancienne session lors d'un `family/switch`, et application du plafond `MAX_FAMILY_MEMBERS` (12) sur `family/link`.
2. **Contrôle d'accès Finance & Miroir SQLite** : protection `require_admin` des 9 routes mutant l'entrepôt partagé ou le quota EODHD, et auto-réparation du miroir SQLite `finance_user_watchlists` si vide/désaligné par rapport à PostgreSQL.
3. **CSP Sandbox, Magic-Bytes & Médias** : ajout de `frame-ancestors 'self'` sur les présentations HTML inline, centralisation `PUBLIC_PAGE_SANDBOX_CSP`, vérification magic-bytes + `CSP: sandbox` sur les fichiers complémentaires de `visual_docs`, et verrou `.with_for_update()` sur la suppression de sons.
4. **Quotas Proxy/Backend & Arrêt Propre** : alignement des plafonds Jarvis (`15 Mo` audio / `16 Mo` multipart) et Brain (`40 MiB`), durcissement d'en-têtes du proxy SSE Arène, affinité event-loop de `_WAKE_EVENT` dans `brain_jobs`, et drainage coopératif de `arena_jobs`, `brain_jobs` + checkpoint WAL `brain_index.db` lors de `prepare-shutdown`.
5. **Hygiène statique ciblée** : suppression de l'import dupliqué `require_admin` (`routers/finance.py:17`) et factorisation des DDL SQLite dupliqués (`brain_views`, `brain_zoom_cache`) dans `_SCHEMA_SQL` de `brain_index.py`.

## 2. Décisions Validées (One-Way Doors)

- **OWD-1 — Contrôle d'accès Finance (`require_admin` sur les 9 routes)** : **VALIDÉ (Option A)**. Les 9 routes mutant l'entrepôt SQLite partagé ou consommant le quota EODHD exigent `Depends(require_admin)`.
- **OWD-2 — Révocation de session sur `POST /api/family/switch/{target_user_id}`** : **VALIDÉ (Option A)**. Le basculement révoque systématiquement l'`AuthSession` du cookie courant avant d'émettre la nouvelle session.
- **OWD-3 — Périmètre du plan** : **VALIDÉ (Option A)**. Exécution des 5 tranches (`T1` à `T5`) ; découpage des monolithes (> 1 500 L) et refonte Alembic pure de `db_bootstrap.py` laissés en chantiers dédiés ultérieurs.

## 3. Découpage & Suivi des Tranches

- [x] **T1 — Durcissement Auth, Cookies HTTPS & Famille (`specs/01`)**
  `[One-Way] · [Runtime] · [~75 lines / 3 files] · [Seams checked: Yes]`
- [x] **T2 — Contrôle d'accès Admin Finance & Auto-resync Miroir Watchlists (`specs/04`)**
  `[One-Way] · [Runtime] · [~65 lines / 1 file] · [Seams checked: Yes]`
- [x] **T3 — Harmonisation CSP Sandbox, Magic-Bytes Fichiers & Verrou Sons (`specs/08`)**
  `[Two-Way] · [Runtime] · [~95 lines / 5 files] · [Seams checked: Yes]`
- [x] **T4 — Alignement Quotas Proxy/Uploads & Drainage Arrêt Propre (`specs/00`, `03`, `06`)**
  `[Two-Way] · [Runtime] · [~115 lines / 6 files] · [Seams checked: Yes]`
- [x] **T5 — Nettoyage Statique Ciblé (Imports & DDL SQLite Brain)**
  `[Two-Way] · [Static] · [~35 lines / 3 files] · [Seams checked: Yes]`

## 4. Journal de Preuves

- **T1** : `specs/01-auth-users-system.md`, `backend/app/auth.py`, `backend/app/routers/auth.py`, `backend/app/routers/family.py`, `backend/tests/test_family.py`.
  - Commande : `cd backend && .venv/bin/python -m pytest tests/test_family.py tests/test_api_keys_routes.py -q` → **`8 passed`** (`3 passed` sur `test_family.py` + `5 passed` sur `test_api_keys_routes.py`).
- **T2** : `specs/04-finance-data-screener-dossier.md`, `backend/app/routers/finance.py`, `backend/tests/test_finance.py`.
  - Commande : `cd backend && .venv/bin/python -m pytest tests/test_finance.py tests/test_finance_sync_sources.py tests/test_finance_screener.py tests/test_finance_insiders.py tests/test_finance_thematic_reports.py -q` → **`64 passed`**.
- **T3** : `specs/08-creative-studios-media.md`, `backend/app/page_runtime.py`, `backend/app/routers/pages.py`, `backend/app/routers/presentations.py`, `backend/app/routers/visual_docs.py`, `backend/app/routers/sounds.py`, `backend/tests/test_visual_documents.py`, `backend/tests/test_presentations_api.py`.
  - Commande : `cd backend && .venv/bin/python -m pytest tests/test_visual_documents.py tests/test_presentations_api.py tests/test_sounds.py tests/test_pages*.py -q` → **`21 passed`** (+ suite `test_pages*.py` incluse dans les **`30 passed`** collatéraux).
- **T4** : `specs/00-architecture.md`, `specs/03-arena-debates.md`, `specs/06-brain-second-brain.md`, `frontend/app/api/conversations/[id]/jarvis/route.ts`, `frontend/app/api/arena/debates/[id]/events/route.ts`, `backend/app/routers/brain.py`, `backend/app/arena_jobs.py`, `backend/app/brain_jobs.py`, `backend/app/routers/system.py`, `backend/tests/test_shutdown.py`, `frontend/tests/arena.test.mjs`.
  - Commandes :
    - `cd backend && .venv/bin/python -m pytest tests/test_shutdown.py tests/test_brain_jobs.py tests/test_brain_io.py -q` → **`6 passed`** (0 `RuntimeError` multi-loop).
    - `cd frontend && npx tsc --noEmit && npx eslint "app/api/conversations/[id]/jarvis/route.ts" "app/api/arena/debates/[id]/events/route.ts" && node --test tests/arena.test.mjs tests/security-and-ux-audit.test.mjs` → **`0 erreur` TS/ESLint, `12/12 pass`**.
- **T5 & Non-régression collatérale** : `backend/app/routers/finance.py`, `backend/app/brain_index.py`, `backend/app/brain_zoom.py`.
  - Commandes :
    - `cd backend && .venv/bin/python -m pytest tests/test_brain*.py -q` → **`28 passed`**.
    - `cd backend && .venv/bin/python -m pytest tests/test_arena*.py tests/test_pages*.py -q` → **`30 passed`**.

## 5. Prochaine Tranche

Aucune — plan terminé.
