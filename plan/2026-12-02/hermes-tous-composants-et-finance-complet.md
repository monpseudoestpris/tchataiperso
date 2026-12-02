# Plan — Câblage complet des composants cLAIr et Mode Finance complet dans Hermes

Créé le : 2026-12-02
Statut : TERMINÉ

## 1. Demande & Objectif Vérifiable
Câbler tous les composants / studios cLAIr dans **Hermes** (`local_autonomous` + Gateway MCP `/api/hermes/mcp`) et doter Hermes d'un **mode Finance complet** capable, sur une consigne complète, de créer et enregistrer un screener technique/fondamental dans `FinanceSavedScreener`, d'exécuter le filtrage, de calculer des niveaux d'achat déterministes (supports/résistances, Fibonacci, MM clés, Bollinger/Supertrend, Stop-Loss/Objectifs ATR(14) + R/R, valeur intrinsèque), de créer des indicateurs techniques personnalisés et de gérer les watchlists, tout en ouvrant directement les ressources créées depuis `HermesAgentModal`.

Critères de succès vérifiables :
- `finance_buy_levels.py` & `finance_write_tools.py` testés et passants (`pytest`).
- Tous les studios (`finance`, `notes`, `presentations`, `create_page`, `videos`, `media`, `visual_docs`, `components`, `workspace`) exposés dans `CLAIR_TOOL_REGISTRY` avec permissions granulaires par pack (local + MCP).
- Événements SSE `studio_actions` émis et exploitables dans `HermesAgentModal` + `chat-app.tsx`.
- `pytest` (Hermes + Finance), `npm --prefix frontend run typecheck`, `eslint`, `npm --prefix frontend test` et `npm --prefix frontend run build` PASS.

## 2. Décisions Validées (One-Way Doors)
1. **Outils cochés par défaut dans Hermes** : `web_search`, `memory`, `skills`, `code_execution`, `finance` (+ boutons rapides « Mode Finance », « Tout activer », « Essentiel »).
2. **Persistance automatique Finance** : `finance_save_screener` / `finance_update_screener` enregistrent directement dans `FinanceSavedScreener`, `finance_create_custom_indicator` dans `FinanceCustomIndicator`, `finance_manage_watchlist` dans `FinanceWatchlist` / `FinanceWatchlistItem` avec isolation stricte `user_id` et zéro suppression silencieuse.
3. **Niveaux d'achat** : calcul déterministe 100 % Python sur barres OHLCV locales (`finance_warehouse.get_stored_eod_bars`, 0 crédit EODHD), combinant supports/résistances, Fibonacci, MM clés, Bollinger/Supertrend, Stop-Loss/Objectifs ATR(14) + R/R et rappel fondamental/intrinsèque.

## 3. Découpage & Suivi des Tranches
- [x] **T1** — Outils Finance d'écriture & Moteur de Niveaux d'Achat (`finance_buy_levels.py`, `finance_write_tools.py`, `finance_chat_tools.py`, `test_finance_hermes_tools.py`)
  `[Two-Way] · [Runtime] · [~420 lines / 4 files] · [Seams checked: Yes]`
- [x] **T2** — Câblage complet du Registre Hermes (`CLAIR_TOOL_REGISTRY` & MCP) (`schemas.py`, `tool_registry.py`, `hermes_studio_bridge.py`, `hermes_leases.py`, `routers/hermes_mcp.py`, `test_hermes.py`)
  `[Two-Way] · [Runtime] · [~450 lines / 5 files] · [Seams checked: Yes]`
- [x] **T3** — Orchestration Hermes : Directives Métier, Budgets ReAct & Événements SSE `studio_actions` (`hermes_tools.py`, `hermes_agent.py`, `test_hermes.py`)
  `[Two-Way] · [Runtime] · [~280 lines / 3 files] · [Seams checked: Yes]`
- [x] **T4** — Interface `HermesAgentModal` & Ouverture directe des Studios (`frontend/lib/api.ts`, `hermes-agent-modal.tsx`, `hermes-agent-modal.module.css`, `chat-app.tsx`)
  `[Two-Way] · [Runtime] · [~320 lines / 5 files] · [Seams checked: Yes]`
- [x] **T5** — Vérification finale, Audit Sécurité & Mise à jour `plan/` + `HANDOFF.md`
  `[Two-Way] · [Static] · [~60 lines / 2 files] · [Seams checked: N/A]`

## 4. Journal de Preuves
- **T1** : `backend/app/finance_buy_levels.py`, `backend/app/finance_write_tools.py`, `backend/app/finance_chat_tools.py`, `backend/tests/test_finance_hermes_tools.py` — `backend/.venv/bin/python -m pytest -o pythonpath=backend backend/tests/test_finance_hermes_tools.py backend/tests/test_finance_chat_tools.py -q -p no:logging` -> **10 passed, 0 failed**.
- **T2** : `backend/app/schemas.py`, `backend/app/tool_registry.py`, `backend/app/hermes_studio_bridge.py`, `backend/app/hermes_leases.py`, `backend/app/routers/hermes_mcp.py`, `backend/tests/test_hermes.py` — `backend/.venv/bin/python -m pytest -o pythonpath=backend backend/tests/test_hermes.py backend/tests/test_finance_hermes_tools.py backend/tests/test_maintainability_hardening.py -q -p no:logging` -> **34 passed, 0 failed**.
- **T3** : `backend/app/hermes_tools.py`, `backend/app/hermes_agent.py`, `backend/tests/test_hermes.py` — `backend/.venv/bin/python -m pytest -o pythonpath=backend backend/tests/test_hermes.py backend/tests/test_finance_hermes_tools.py -q -p no:logging` -> **21 passed, 0 failed**.
- **T4** : `frontend/lib/api.ts`, `frontend/components/hermes-agent-modal.tsx`, `frontend/components/hermes-agent-modal.module.css`, `frontend/components/chat-app.tsx` — `npm --prefix frontend run typecheck` (0 error), `eslint --max-warnings 0` (`hermes-agent-modal.tsx`, `lib/api.ts` : 0 error, 0 warning), `npm --prefix frontend test` (**126 passed, 0 failed**), `npm --prefix frontend run build` (**PASS**).
- **T5** : `backend/.venv/bin/python -m pytest -o pythonpath=backend -k "finance or hermes" backend/tests -q -p no:logging` -> **221 passed, 0 failed** ; audit isolation `user_id`, permissions MCP par pack et requêtes paramétrées SQLite/SQLAlchemy validé.

## 5. Prochaine Tranche
Aucune — Plan terminé.
