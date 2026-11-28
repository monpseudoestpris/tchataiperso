# Sauvegarde, Nommage & Classement des « Filtres persos » dans le Screener

- **Créé le** : 2026-11-28
- **Statut** : TERMINÉ

## 1. Demande & Objectif Vérifiable
Remplacer la famille « Autres » du Screener boursier par un espace persistant **« Filtres persos »** permettant à chaque utilisateur :
1. De sauvegarder l'intégralité de ses configurations de filtrage Screener (critères, unité temporelle, type d'actif, marchés/pays/bourses/zones/indices/watchlist, hygiène, scoring, tri et colonnes affichées).
2. De les **nommer** et de les **classer** par catégorie thématique (avec création libre de catégories et renommage groupé) ainsi que par ordre d'affichage (`is_pinned` ★ + `position` ↑/↓).
3. D'y retrouver automatiquement ses **19 filtres précédemment enregistrés dans « Autres »** (Uncle Stock), initialisés comme de vrais filtres personnels éditables, reclassables et supprimables sans résurrection au rafraîchissement, pré-classés en 4 catégories (*Baggers & Multibaggers*, *Deep Value & NCAV*, *Conquérir la Bourse*, *Qualité & Greenblatt*).

## 2. Décisions Validées (One-Way Doors)
- **Persistance double (`ADR-0001`)** : Table ORM `finance_saved_screeners` (`FinanceSavedScreener`, scopée par `user_id` avec `UniqueConstraint("user_id", "seed_key")` + migration Alembic `0038_add_finance_saved_screeners` référencée dans `cli.py`) répliquée en miroir dans `finance_warehouse.db` (`finance_user_saved_screeners`).
- **Initialisation idempotente & Anti-résurrection** : Les 19 filtres Uncle Stock sont créés avec leur `seed_key` (`us_*`). En cas de suppression d'un filtre `seed_key`, `is_deleted = True` est conservé en pierre tombale pour empêcher sa recréation automatique au F5, tout en offrant une action explicite `POST /api/finance/screener/saved-filters/restore-defaults`.
- **Architecture Sprout** : Logique backend isolée dans `backend/app/finance_saved_screeners.py` + `backend/app/routers/finance_saved_screeners.py`, et logique/modale frontend isolées dans `frontend/lib/finance-saved-filters.ts` + `frontend/components/finance-screener-saved-modal.tsx` (+ `.module.css`).

## 3. Découpage & Suivi des Tranches
- [x] **T1a — Modèle SQL, Miroir Entrepôt & API CRUD « Filtres persos »**
  `[One-Way] · [Runtime] · [~390 lines / 6 prod files + 1 migration] · [Seams checked: Yes]`
- [x] **T1b — Bascule « Autres » → « Filtres persos » dans le Screener, Outil Tchat IA & Tests Backend**
  `[Two-Way] · [Runtime] · [~145 lines / 5 prod files + 2 test files] · [Seams checked: Yes]`
- [x] **T2 — Interface Screener : Onglet « Filtres persos », Modale Sauvegarde/Classement & Tests Frontend**
  `[Two-Way] · [Runtime] · [~460 lines / 6 prod files + 2 test files + docs] · [Seams checked: Yes]`

## 4. Journal de Preuves
- **Backend (`T1a` + `T1b`)** :
  - Fichiers créés/modifiés : `backend/app/models.py`, `backend/migrations/versions/0038_add_finance_saved_screeners.py`, `backend/app/cli.py`, `backend/app/finance_warehouse.py`, `backend/app/finance_saved_screeners.py`, `backend/app/routers/finance_saved_screeners.py`, `backend/app/routers/finance.py`, `backend/app/finance_screener_presets_uncle_stock.py`, `backend/app/finance_screener.py`, `backend/app/finance_chat_tools.py`, `backend/tests/test_finance_saved_screeners.py`, `backend/tests/test_finance_screener_presets.py`.
  - Exécutions :
    - `HTTPS_PROXY=http://127.0.0.1:9 HTTP_PROXY=http://127.0.0.1:9 backend/.venv/bin/python -m pytest -o pythonpath=backend backend/tests/test_migrations.py backend/tests/test_finance_saved_screeners.py backend/tests/test_finance_screener_presets.py -q` -> **13 passed, 0 failed**.
    - Suite complète `pytest backend/tests -q` (+ correctif révision `0038` dans `cli.py`) -> **748 passed, 0 failed**.
- **Frontend & Documentation (`T2`)** :
  - Fichiers créés/modifiés : `frontend/lib/finance-api.ts`, `frontend/lib/finance-saved-filters.ts`, `frontend/components/finance-screener-saved-modal.tsx`, `frontend/components/finance-screener-saved-modal.module.css`, `frontend/components/finance-screener-presets-bar.tsx`, `frontend/components/finance-screener-panel.tsx`, `frontend/components/finance-screener-panel.module.css`, `frontend/tests/finance-saved-filters.test.mjs`, `frontend/tests/finance-screener-presets.test.mjs`, `GLOSSARY.md`, `HANDOFF.md`.
  - Exécutions :
    - `npm --prefix frontend run typecheck` -> **0 error**.
    - `frontend/node_modules/.bin/eslint -c frontend/eslint.config.mjs frontend/lib/finance-api.ts frontend/lib/finance-saved-filters.ts frontend/components/finance-screener-saved-modal.tsx frontend/components/finance-screener-presets-bar.tsx frontend/components/finance-screener-panel.tsx --max-warnings 0` -> **0 error, 0 warning**.
    - `npm --prefix frontend test` -> **76 passed, 0 failed**.
    - `npm --prefix frontend run build` -> **Next.js 16.4.6 Turbopack build OK**.

## 5. Prochaine Tranche
Aucune — plan terminé.
