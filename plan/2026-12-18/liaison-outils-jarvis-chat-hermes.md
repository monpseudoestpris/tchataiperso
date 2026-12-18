# Plan — Liaison complète Tchat, Jarvis (11 personnalités) & Hermes Agent aux nouvelles fonctions

Créé le : 2026-12-18 · Statut : TERMINÉ

## Demande & Objectif Vérifiable
Relier le **Mode Jarvis (et ses 11 personnalités)**, le **Tchat principal** et **Hermes Agent (local + serveur MCP)** à l'ensemble des fonctionnalités nouvelles de **clAIr** (Finance Cockpit Pro / Journal Bourse / Portefeuilles / Fiches Slides / Écriture Finance, Studio Cours Flashback / Oscours / Méthodo / Exos 6 disciplines, Studio Langues / Prononciation, Studio Code, Arène de Réflexion, Studio Audio Lyria/TTS/Voix, Studio Image BD/NB3, Mode Hors-Ligne), en respectant strictement l'isolation `user_id`, le filtrage `user.disabled_modules` et le Mode Hors-Ligne.

## Décisions Validées (One-Way Doors)
1. **Outils d'écriture Finance dans le Tchat et Jarvis** : `FINANCE_WRITE_CHAT_TOOLS` (actions non-destructives isolées `user_id`) activés dans le Tchat et Jarvis comme sur Hermes.
2. **Action UI `learn` (Cours)** : pointe vers le nouveau Studio Cours Flashback (`/studio/learn` en nouvel onglet, avec `?themeId=...&tab=...`).
3. **Zéro migration DB** : réutilisation stricte des tables existantes et de `Message.sources` (`ChatToolAction`).

## Découpage & Suivi des Tranches
- [x] **T1a — Nouveaux outils Finance & Onglets/Médias enrichis** `[Two-Way] · [Runtime] · [~320 lines / 4 files] · [Seams checked: Yes]`
- [x] **T1b — Nouveaux outils Studios Apprentissage & Réflexion (`studio_courses`, `studio_language`, `studio_code`, `studio_arena`)** `[Two-Way] · [Runtime] · [~380 lines / 4 files] · [Seams checked: Yes]`
- [x] **T2 — Liaison complète du Tchat Principal (`chat_studio_agent.py` + `finance_chat_agent.py`)** `[Two-Way] · [Runtime] · [~250 lines / 3 files] · [Seams checked: Yes]`
- [x] **T3 — Liaison complète Mode Jarvis & 11 Personnalités** `[Two-Way] · [Runtime] · [~300 lines / 5 files] · [Seams checked: Yes]`
- [x] **T4 — Liaison complète Hermes Agent (Autonome Local + Serveur MCP)** `[Two-Way] · [Runtime] · [~280 lines / 6 files] · [Seams checked: Yes]`
- [x] **T5 — Dispatcher UI Frontend, Commandes `/` & Correctifs Action Cards** `[Two-Way] · [Runtime] · [~220 lines / 4 files] · [Seams checked: Yes]`

## Journal de Preuves
- **T1a** : `finance_new_chat_tools.py`, `finance_chat_tools.py`, `chat_studio_tools.py`, `test_new_finance_chat_tools.py` — `.venv/bin/python -m pytest tests/test_new_finance_chat_tools.py -q` → `5 passed` ; `tests/test_finance_chat_tools.py` → `6 passed`.
- **T1b** : `learning_chat_tools.py`, `chat_studio_tools.py`, `user_modules.py`, `test_learning_chat_tools.py` — `.venv/bin/python -m pytest tests/test_learning_chat_tools.py -q` → `3 passed`.
- **T2** : `chat_studio_agent.py`, `finance_chat_agent.py`, `test_chat_studio_tools.py` — `.venv/bin/python -m pytest tests/test_chat_studio_tools.py tests/test_finance_chat_agent.py -q` → `12 passed`.
- **T3** : `jarvis_tools.py`, `jarvis.py`, `jarvis_personas.py`, `jarvis_actions.py`, `test_jarvis.py` — `.venv/bin/python -m pytest tests/test_jarvis.py -q` → `14 passed`.
- **T4** : `tool_registry.py`, `hermes_studio_bridge.py`, `schemas.py`, `hermes_agent.py`, `routers/hermes.py`, `test_hermes.py` — `.venv/bin/python -m pytest tests/test_hermes.py -k "test_hermes_status_demo_and_fallback or test_hermes_registry_and_status_expose_new_packs_and_respect_disabled_modules" -q` → `2 passed` (19/20 sur toute la suite `test_hermes.py`, 1 échec pré-existant sur le format d'ID session Gateway `test_hermes_run_gateway_forwarding`).
- **T5** : `frontend/lib/api.ts`, `frontend/lib/chat-studio-dispatcher.ts`, `frontend/components/chat-app.tsx`, `frontend/components/hermes-agent-modal.tsx`, `frontend/components/chat-tool-action-card.tsx` — `npm run typecheck` (0 erreur), `npm run lint` (0 erreur/0 warning), `npm test` (`290/290 pass`).

## Prochaine Tranche
Aucune — Plan terminé et fusionné dans `specs/02-chat-messages-context.md` et `specs/09-hermes-mcp-integrations.md`.
