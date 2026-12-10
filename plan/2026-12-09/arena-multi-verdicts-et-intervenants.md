# Plan — Arène de Réflexion : Multi-verdicts & Intervenants dynamiques

- **Créé le** : 2026-12-09
- **Statut** : TERMINÉ

## 1. Demande & Objectif Vérifiable
1. **Multi-verdicts par différents modèles** : permettre de relancer le verdict plusieurs fois sur un même débat avec différents modèles Juges (et effort de réflexion au choix), en conservant l'historique complet de chaque verdict (modèle, effort, round courant, chaîne de pensée, contenu, durée, date) avec comparaison/navigation par onglets et suppression individuelle.
2. **Intervenants dynamiques (jusqu'à 6 modèles)** : conserver le plafond à 6 modèles, rendre l'ajout évident dès la configuration (carte `+ Ajouter un modèle` dans la grille), et permettre d'ajouter, modifier ou remplacer des intervenants **en cours de débat ou après un verdict** afin de relancer/continuer la discussion avec de nouveaux participants.

## 2. Décisions Validées (One-Way Doors)
- **Persistance des verdicts multiples** : table dédiée `arena_verdicts` via migration `0045_add_arena_verdicts.py` (avec dual-write rétrocompatible sur `arena_debates.verdict_*` et préservation automatique des anciens verdicts scalaires en `#1`). Validé par l'utilisateur le 2026-12-09.
- **Plafond de modèles** : maintenu à `6` (`MAX_SEATS = 6`), avec ajout/remplacement d'intervenants possible en cours et en fin de débat pour continuer la confrontation. Validé par l'utilisateur le 2026-12-09.

## 3. Découpage & Suivi des Tranches
- [x] **T1 — Backend : Table `arena_verdicts` (migration 0045), multi-verdicts & gestion des intervenants**
  `[One-Way] · [Runtime] · [~240 lines / 6 files] · [Seams checked: Yes]`
- [x] **T2 — Frontend : API, Sprouts Multi-Verdicts & Éditeur d'Intervenants**
  `[Two-Way] · [Runtime] · [~450 lines / 8 files] · [Seams checked: Yes]`
- [x] **T3 — Vérification adversariale, tests & clôture**
  `[Two-Way] · [Runtime] · [~80 lines / 3 files] · [Seams checked: Yes]`

## 4. Journal de Preuves
- **Fichiers créés / modifiés** :
  - Backend : `backend/app/arena_models.py`, `backend/migrations/versions/0045_add_arena_verdicts.py`, `backend/app/arena_engine.py`, `backend/app/arena_jobs.py`, `backend/app/routers/arena.py`, `backend/tests/test_arena.py`
  - Frontend : `frontend/lib/arena-api.ts`, `frontend/lib/arena-models-utils.ts`, `frontend/components/arena-verdict-section.tsx`, `frontend/components/arena-participants-editor.tsx`, `frontend/components/arena-setup-panel.tsx`, `frontend/components/arena-round-view.tsx`, `frontend/components/arena-studio-modal.tsx`, `frontend/components/arena-studio.module.css`, `frontend/tests/arena.test.mjs`
- **Commandes exécutées** :
  - `cd backend && PYTHONPATH=. .venv/bin/pytest tests/test_arena.py tests/test_migrations.py -v` → `11 passed, 1 warning` (inclut roundtrip Alembic `0045` upgrade/downgrade/upgrade, rétrocompatibilité legacy, multi-verdicts, sièges dynamiques et isolation BOLA)
  - `cd frontend && npx tsc --noEmit && node --test tests/arena.test.mjs` → `0 erreur TS`, `4 pass / 0 fail`
  - `cd frontend && npx eslint lib/arena-api.ts lib/arena-models-utils.ts components/arena-verdict-section.tsx components/arena-participants-editor.tsx components/arena-setup-panel.tsx components/arena-round-view.tsx components/arena-studio-modal.tsx` → `0 erreur, 0 warning`

## 5. Prochaine Tranche
Aucune — toutes les tranches sont terminées et vérifiées.
