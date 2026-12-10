# Plan — Studio « Arène de Réflexion » (Confrontation Multi-Modèles de Réflexion)

- **Créé le** : 2026-12-05
- **Statut** : TERMINÉ

## 1. Demande & Objectif Vérifiable
Créer un studio dédié (**Arène de Réflexion**, `/studio/arena` + modale plein écran dans cLAIr) permettant à **2 à 6 modèles de réflexion** de débattre d'un sujet, d'un algorithme ou d'une architecture en opposant leurs points de vue sans complaisance :
- Round 1 en parallèle « à l'aveugle » (zéro biais d'ancrage), Rounds 2..N en critiques croisées (pensée privée, argument public uniquement) avec badge d'évolution (`Maintient` / `Ajuste` / `Se rallie`), et Verdict final structuré par un modèle Juge.
- Chaînes de pensée (`thinking`) streamées en temps réel dans des blocs repliables + effort de réflexion configurable globalement et par siège.
- Intervention humaine entre rounds (nouvelle contrainte / question ciblée + `+1 Round`), interruption à tout moment, contexte/code + pièces jointes + Recherche Web SearXNG optionnelle.
- Persistance SQLite isolée `user_id` (historique réouvrable et prolongeable + panels favoris) et passerelles 1-clic vers le Deuxième Cerveau, le Tchat et l'export Markdown.

## 2. Décisions Validées (One-Way Doors)
1. **Studio dédié** distinct du *Conseil IA* (`multi_agent.py`), accessible en modale plein écran et via `/studio/arena`.
2. **2 à 6 sièges libres** (mêmes modèles ou modèles différents) + posture épistémique optionnelle par siège + règle anti-complaisance stricte + presets 1-clic.
3. **Protocole Blind Round 1 → Critiques croisées Rounds 2..N → Verdict final du Juge**, avec enchaînement fluide sur N rounds (ou mode Pas à pas), interruption, et intervention humaine entre rounds.
4. **Thinking privé, argument public** : chaînes de pensée streamées et repliables dans l'UI, mais seules les réponses publiques circulent entre modèles.
5. **Schéma DB additif** : nouvelles tables `arena_panels`, `arena_debates`, `arena_turns` isolées par `user_id` via migration Alembic `0044_add_reasoning_arena.py` (réversible) + `db_bootstrap.py`.

## 3. Découpage & Suivi des Tranches

- [x] **T1 — Modèle de données, Migration Alembic `0044` & `db_bootstrap`**
  `[One-Way] · [Runtime] · [~220 lines / 4 files] · [Seams checked: Yes]`
- [x] **T2 — Moteur d'orchestration Arène (`arena_engine.py`)**
  `[Two-Way] · [Runtime] · [~460 lines / 1 file] · [Seams checked: N/A]`
- [x] **T3 — Routeur FastAPI `/api/arena/*`, Passerelle 2e Cerveau & Tests Backend**
  `[One-Way] · [Runtime] · [~490 lines / 3 files] · [Seams checked: Yes]`
- [x] **T4 — Client API SSE, Types & Helpers Frontend**
  `[Two-Way] · [Runtime] · [~340 lines / 2 files] · [Seams checked: N/A]`
- [x] **T5 — Interface Studio « Arène de Réflexion » (Setup, Vue Par Round/Fil, Verdict, Historique)**
  `[Two-Way] · [Runtime] · [~1200 lines / 4 new files] · [Seams checked: N/A]`
- [x] **T6 — Intégration cLAIr (`/studio/arena`, `ToolsModal`, `⌘K`, `chat-app.tsx`) & Vérification Finale**
  `[Two-Way] · [Runtime] · [~110 lines / 6 files] · [Seams checked: Yes]`

## 4. Journal de Preuves
- **T1→T3 Backend** : `backend/app/arena_models.py`, `backend/migrations/versions/0044_add_reasoning_arena.py`, `backend/app/db_bootstrap.py`, `backend/migrations/env.py`, `backend/app/arena_engine.py`, `backend/app/routers/arena.py`, `backend/app/main.py`, `backend/tests/test_arena.py`.
  - `backend/.venv/bin/python -m pytest -o pythonpath=backend backend/tests/test_arena.py backend/tests/test_migrations.py -q -p no:logging` → **6 passed, 0 failed**.
- **T4→T6 Frontend** : `frontend/lib/arena-api.ts`, `frontend/components/arena-setup-panel.tsx`, `frontend/components/arena-round-view.tsx`, `frontend/components/arena-studio-modal.tsx`, `frontend/components/arena-studio.module.css`, `frontend/lib/studio-standalone-registry.ts`, `frontend/lib/chat-studio-dispatcher.ts`, `frontend/components/studio-standalone-shell.tsx`, `frontend/components/tools-modal.tsx`, `frontend/components/spatial-command-palette.tsx`, `frontend/components/chat-app.tsx`, `frontend/tests/arena.test.mjs`, `frontend/tests/cross-tab-bridge.test.mjs`.
  - `npm --prefix frontend run typecheck` → **PASS (0 error)**.
  - `eslint ... --max-warnings 0` → **PASS (0 error, 0 warning)**.
  - `npm --prefix frontend test` → **PASS (177 passed, 0 failed)**.
  - `npm --prefix frontend run build` → **PASS**.

## 5. Prochaine Tranche
Aucune — toutes les tranches (`T1`→`T6`) sont terminées et vérifiées.
