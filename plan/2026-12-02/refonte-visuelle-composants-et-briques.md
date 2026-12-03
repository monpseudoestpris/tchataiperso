# Refonte Visuelle des Composants Dynamiques, Correctif Labels & Nouvelles Briques

Créé le : 2026-12-02 · Statut : TERMINÉ

## 1. Demande & Objectif Vérifiable
Revoir le visuel de l'atelier « Mes Composants » :
1. **Corriger le bug des labels bruts `{'label': 'Protéines', 'default': 40}`** dans les champs `weighted_mix`, `select` et `multiselect` (double assainissement backend + frontend guérissant immédiatement les composants déjà persistés).
2. **Enrichir le catalogue de briques visuelles (23 → 28 briques)** avec 5 nouvelles briques interactives (`radar_chart`, `progress_bars`, `schedule_grid`, `decision_matrix`, `accordion`) câblées bout-en-bout (Manifest, Wizard, Engine, Frontend Sprout).
3. **Mode Plein Écran par défaut & Interface plus aérée** : bascule Plein écran / Fenêtre dans l'en-tête, bouton de repli du panneau d'édition en mode Concevoir, grille d'aperçu adaptative `@container`, espacements et hiérarchie visuelle alignés sur cLAIr, et recherche rapide dans le catalogue de briques.

## 2. Décisions Validées (One-Way Doors)
- Aucun One-Way Door : ajouts rétrocompatibles (zéro migration DB, `ComponentUiBrickKind` additif, normalisation automatique à la lecture via `normalize_manifest`).

## 3. Découpage & Suivi des Tranches
- [x] **T1 — Correctif labels `{'label': ...}` (Backend + Frontend) & tests de régression**
  `[Two-Way] · [Runtime] · [~160 lines / 5 files] · [Seams checked: Yes]`
- [x] **T2 — Ajout des 5 nouvelles briques UI (`radar_chart`, `progress_bars`, `schedule_grid`, `decision_matrix`, `accordion`) côté Backend & Types Frontend**
  `[Two-Way] · [Runtime] · [~180 lines / 4 files] · [Seams checked: Yes]`
- [x] **T3 — Module Sprout `dynamic-component-extra-widgets.tsx` & câblage Renderer + recherche Catalogue**
  `[Two-Way] · [Runtime] · [~450 lines / 3 files] · [Seams checked: Yes]`
- [x] **T4 — Mode Plein Écran, Aération UI, `@container` adaptatif & Vérification globale**
  `[Two-Way] · [Runtime] · [~320 lines / 4 files] · [Seams checked: Yes]`

## 4. Journal de Preuves
- **Fichiers modifiés / créés** :
  - `backend/app/dynamic_component_manifest.py` (`_extract_option_label_and_weight`, `_clean_weighted_default_value`, 5 nouvelles briques)
  - `backend/app/dynamic_component_engine.py` (`_UI_KIND_CONTRACTS`, fallbacks déterministes & mapping `default_by_kind` pour les 5 briques)
  - `backend/app/dynamic_component_wizard.py` (prompt + détection mots-clés des 5 briques)
  - `backend/tests/test_dynamic_component_manifest.py` (`test_normalize_manifest_sanitizes_serialized_dict_options`)
  - `frontend/lib/dynamic-components.ts` (`sanitizeComponentOptionLabel`, `extractOptionDefaultWeight`, types & `UI_BRICK_SPECS` 28 briques)
  - `frontend/components/dynamic-component-extra-widgets.tsx` (module Sprout : `RadarChartBrickWidget`, `ProgressBarsBrickWidget`, `ScheduleGridBrickWidget`, `DecisionMatrixBrickWidget`, `AccordionBrickWidget`)
  - `frontend/components/dynamic-component-rich-widgets.tsx`, `dynamic-component-renderer.tsx`, `dynamic-component-brick-cards.tsx`, `dynamic-component-builder.tsx`
  - `frontend/components/dynamic-components-modal.tsx`, `dynamic-components-modal.module.css`, `dynamic-component-renderer.module.css`
  - `frontend/tests/dynamic-components.test.mjs`
- **Commandes vérifiées** :
  - `backend/.venv/bin/python -m pytest -o pythonpath=backend backend/tests/test_dynamic_component_manifest.py backend/tests/test_dynamic_component_engine.py backend/tests/test_components_api.py -q -p no:logging` → **PASS (`13 passed`)**
  - `npm --prefix frontend run typecheck` → **PASS (`0 error`)**
  - `frontend/node_modules/.bin/eslint -c frontend/eslint.config.mjs ... --max-warnings 0` → **PASS (`0 error, 0 warning`)**
  - `npm --prefix frontend test` → **PASS (`127 passed, 0 failed`)**
  - `npm --prefix frontend run build` → **PASS**

## 5. Prochaine Tranche
Terminé — aucune tranche restante.
