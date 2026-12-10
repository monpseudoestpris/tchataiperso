# Plan — Support des images en entrée dans l'Arène de Réflexion

- **Créé le** : 2026-12-08
- **Statut** : TERMINÉ

## 1. Demande & Objectif Vérifiable
Permettre d'ajouter une ou plusieurs images (`.png`, `.jpg`, `.jpeg`, `.webp`) en entrée dans l'Arène de Réflexion (création d'un débat et intervention avant round suivant) avec validation sécurisée, transmission multimodale native aux modèles vision, repli propre pour les modèles non-vision, collage `Ctrl+V`, miniatures et zoom plein écran.

## 2. Décisions Validées (One-Way Doors)
- Aucun One-Way Door : extension rétrocompatible de `ArenaAttachment` (`image_data_url?: string`) stockée dans `ArenaDebate.attachments_json` (zéro migration DB).

## 3. Découpage & Suivi des Tranches
- [x] **T1 — Backend : Upload image, validation stricte et prompts multimodaux**
  `[Two-Way] · [Runtime] · [~160 lines / 3 files] · [Seams checked: Yes]`
- [x] **T2 — Frontend : Upload, collage presse-papiers, miniatures et zoom image**
  `[Two-Way] · [Runtime] · [~180 lines / 4 files] · [Seams checked: Yes]`

## 4. Journal de Preuves
- **Fichiers modifiés** :
  - `backend/app/arena_engine.py`, `backend/app/routers/arena.py`, `backend/tests/test_arena.py`
  - `frontend/lib/arena-api.ts`, `frontend/components/arena-setup-panel.tsx`, `frontend/components/arena-round-view.tsx`, `frontend/components/arena-studio.module.css`, `frontend/tests/arena.test.mjs`
- **Commandes exécutées** :
  - `cd backend && PYTHONPATH=. .venv/bin/pytest tests/test_arena.py -v` → `6 passed, 1 warning`
  - `cd frontend && npx tsc --noEmit && node --test tests/arena.test.mjs` → `0 erreur TS`, `3 pass / 0 fail`

## 5. Prochaine Tranche
Aucune — toutes les tranches sont terminées et vérifiées.
