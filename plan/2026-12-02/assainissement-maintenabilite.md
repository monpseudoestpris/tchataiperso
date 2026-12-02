# Plan — Assainissement Maintenabilité & Propreté du Code (Lots 1, 2 & 3a/3b)

Créé le : 2026-12-02 · Statut : TERMINÉ

## 1. Demande & Objectif Vérifiable
Exécuter les **Lots 1, 2 et 3 (ESLint 0 erreur)** issus de l'audit de maintenabilité (`T1a`→`T3b`) : nettoyage du code mort, durcissement runtime backend/frontend, et élimination intégrale des **67 erreurs ESLint** du dépôt sans aucun `eslint-disable` ajouté.

## 2. Décisions Validées (One-Way Doors)
- Aucun One-Way Door (`100 % Two-Way`).
- `OLDPROJECT.md` conservé intact (suivi par Git).
- `backend/ruff.toml` retenu au lieu de `backend/pyproject.toml` pour préserver le `rootdir` de `pytest -o pythonpath=backend`.
- Ré-exports de compatibilité maintenus dans `routers/hermes_mcp.py` et `routers/finance_backtest.py`.

## 3. Découpage & Suivi des Tranches
- [x] **`T1a` — Nettoyage code mort frontend & config ESLint**  
  `[Two-Way] · [Static] · [2 317 L supprimées / 6 files] · [Seams checked: Yes]`
- [x] **`T1b` — Hygiène racine & configuration `ruff` backend**  
  `[Two-Way] · [Static] · [14 L créées / 1 file + nettoyage racine] · [Seams checked: N/A]`
- [x] **`T2a` — Fuites SQLite, `httpx.AsyncClient` & `_PROVIDER_FALLBACK_ERRORS`**  
  `[Two-Way] · [Runtime] · [~65 L / 3 files + tests] · [Seams checked: Yes]`
- [x] **`T2b` — Direction des couches (`Domaine -> Routeur`) & bornage des caches**  
  `[Two-Way] · [Runtime] · [~220 L / 2 nouveaux modules + 8 files] · [Seams checked: Yes]`
- [x] **`T2c` — Durcissement lifecycles async & `fetch` UI**  
  `[Two-Way] · [Runtime] · [~80 L / 6 files] · [Seams checked: N/A]`
- [x] **`T3a` — Éliminer les 30 erreurs ESLint statiques**  
  `[Two-Way] · [Static] · [~45 L / 7 files] · [Seams checked: N/A]`  
  5 `no-explicit-any` (`chat-app.tsx`, `finance-modal.tsx`), 23 `no-unescaped-entities` (`blog-modal.tsx`, `deep-search-modal.tsx`, `finance-modal.tsx`, `learn-cloze.tsx`), 1 `no-html-link-for-pages` (`course-studio-modal.tsx` → `<Link />`), 1 `no-this-alias` (`cross-tab-bridge.test.mjs`).
- [x] **`T3b` — Corriger les 28 erreurs ESLint React 19 Hooks**  
  `[Two-Way] · [Runtime] · [~160 L / 11 files] · [Seams checked: N/A]`  
  Suppression des `setState` synchrones dans `useEffect` (ajustement au rendu React 19 ou `queueMicrotask` gardé), déplacement des 6 écritures `.current` de `chat-app.tsx` dans `useEffect`, suppression du ref mort `lastAutoRefreshRef` dans `blog-modal.tsx` (`purity`), timer toast déclaratif dans `topic-modal.tsx` (`refs`), nettoyage des 4 imports/helpers orphelins créés.

## 4. Journal de Preuves
- **Backend** : `test_maintainability_hardening.py` (`14 passed`), `test_providers.py` + `test_finance.py` (`184 passed`), `test_hermes.py` + `test_voice.py` + `test_model_profiles.py` (`25 passed`), `-k "backtest or finance_funds"` (`19 passed`), `-k brain` (`22 passed`), `0` violation `Domaine -> Routeur`.
- **Frontend** :
  - `cd frontend && npx eslint . --format json` → **0 errors, 61 warnings sur 12 fichiers** *(vs baseline `67 errors, 151 warnings sur 21 fichiers` → **-67 erreurs (100 %), -90 warnings**)*.
  - `frontend/node_modules/.bin/eslint ... finance-custom-indicator-modal.tsx creativity-control.tsx settings-modal.tsx course-studio-modal.tsx cross-tab-bridge.test.mjs --max-warnings 0` → **PASS** (`0 err / 0 warn`).
  - `npm --prefix frontend run typecheck` → **PASS** (`0 error`).
  - `npm --prefix frontend test` → **PASS** (`114 passed, 0 failed`).
  - `npm --prefix frontend run build` → **PASS** (`next build` 22.4 s, TS 22.8 s, 3/3 routes statiques).

## 5. Prochaine Tranche
Lots 1, 2 et 3 ESLint `TERMINÉ`. Prochaines étapes optionnelles sur demande : **commit atomique** des Lots 1–3, ou **slicing des monolithes** (`T4a` `ChatStudiosHost` hors `chat-app.tsx`, `T4b` `routers/messages.py`, `T4c` `lib/api.ts`).
