# Plan — Onglet Debug Fondamentaux (Admin uniquement) dans Finance

- **Créé le** : 2026-11-30
- **Statut** : TERMINÉ

## 1. Demande & Objectif Vérifiable
Ajouter dans le module **Marchés Financiers** (`2 · Fondamentaux & Ratios` de `FinanceModal`) un onglet **Debug** réservé **exclusivement aux administrateurs** (`user.is_admin === true` côté UI + `Depends(require_admin)` côté API), présentant **toutes les métriques fondamentales** du titre sélectionné classées par type/catégorie avec valeur (formatée, brute, et contrôle croisé Dossier ↔ Screener) et détail complet du calcul (formule, substitution numérique, étapes intermédiaires).

## 2. Décisions Validées (One-Way Doors)
- Zéro migration SQL : lecture seule des données déjà calculées par le dossier et stockées dans `finance_warehouse.db`.
- Emplacement UI : sous-onglet `Debug` dans `2 · Fondamentaux & Ratios` de `FinanceModal` (contextuel au titre actif).
- Double verrouillage Admin : prop `isAdmin` côté UI (`chat-app.tsx` + `studio-standalone-shell.tsx`) + `Depends(require_admin)` sur `GET /api/finance/debug/fundamentals`.
- Modules Sprout : `backend/app/finance_debug_metrics.py`, `frontend/lib/finance-debug-api.ts`, `frontend/components/finance-debug-panel.tsx` & `.module.css`.

## 3. Découpage & Suivi des Tranches

- [x] **T1a — Moteur backend Sprout d'audit des métriques fondamentales**
  `[Two-Way] · [Runtime] · [~460 lines / 1 file] · [Seams checked: Yes]`
- [x] **T1b — Endpoint Admin-Only & Tests Backend**
  `[Two-Way] · [Runtime] · [~240 lines / 2 files] · [Seams checked: Yes]`
- [x] **T2a — Client API & Panneau UI `FinanceDebugPanel`**
  `[Two-Way] · [Runtime] · [~470 lines / 3 files] · [Seams checked: N/A]`
- [x] **T2b — Câblage Admin-Only dans `FinanceModal` & Vérification complète**
  `[Two-Way] · [Runtime] · [~60 lines / 4 files] · [Seams checked: Yes]`

## 4. Journal de Preuves
- **Fichiers créés / modifiés** :
  - `backend/app/finance_debug_metrics.py` (nouveau)
  - `backend/app/routers/finance.py` (`GET /api/finance/debug/fundamentals` avec `Depends(require_admin)`)
  - `backend/tests/test_finance_debug.py` (nouveau)
  - `frontend/lib/finance-debug-api.ts` (nouveau)
  - `frontend/components/finance-debug-panel.tsx` + `frontend/components/finance-debug-panel.module.css` (nouveaux)
  - `frontend/components/finance-modal.tsx`, `frontend/components/chat-app.tsx`, `frontend/components/studio-standalone-shell.tsx`
  - `frontend/tests/finance-debug-panel.test.mjs` (nouveau)
- **Commandes vérifiées** :
  - `HTTPS_PROXY=http://127.0.0.1:9 HTTP_PROXY=http://127.0.0.1:9 backend/.venv/bin/python -m pytest -o pythonpath=backend backend/tests/test_finance_debug.py backend/tests/test_finance.py -q -p no:logging` → **PASS (`42 passed, 0 failed`)**
  - `npm --prefix frontend run typecheck` → **PASS (`0 error`)**
  - `frontend/node_modules/.bin/eslint -c frontend/eslint.config.mjs frontend/lib/finance-debug-api.ts frontend/components/finance-debug-panel.tsx --max-warnings 0` → **PASS (`0 error, 0 warning`)**
  - `npm --prefix frontend test` → **PASS (`90 passed, 0 failed`)**
  - `npm --prefix frontend run build` → **PASS (`Compiled successfully`)**

## 5. Prochaine Tranche
Aucune — plan `TERMINÉ`.
