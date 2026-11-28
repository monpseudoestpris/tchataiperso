# Studios Autonomes Multi-Onglets (`/studio/[tool]`) & Pont Temps Réel Inter-Onglets

- **Créé le** : 2026-11-28
- **Statut** : TERMINÉ

## 1. Demande & Objectif Vérifiable
Permettre d'ouvrir et d'utiliser les 13 Studios autonomes de **cLAIr** (**Marchés Financiers**, **Mes Vidéos**, **Studio Présentations**, **Mes Composants**, **Documents Illustrés**, **cLAIr Pages**, **Hermes Agent**, **Studio Image**, **Sons & Musique**, **Blogs**, **Mode Réviser**, **DeepSearch**, **Cours**) dans **d'autres onglets du navigateur** en parallèle de l'application principale de Tchat (`/`), tout en garantissant :
1. **Zéro surcharge mémoire inutile** : un onglet `/studio/finance` ne monte ni `<ChatApp />`, ni l'historique des conversations, ni les 14 autres modales en arrière-plan.
2. **Partage transparent de session & continuité métier** : réutilisation native du cookie `HttpOnly` `tchat_session` (`SameSite=Lax`) et pont temps réel inter-onglets (`BroadcastChannel`) pour que *« Envoyer au tchat »*, *« Joindre une vidéo »* ou *« Ouvrir ce rapport en Document Illustré »* depuis un onglet outil alimente directement l'onglet Tchat ouvert (avec repli ouverture d'un onglet `/?handoff=1` si aucun onglet Tchat n'est actif).
3. **Sûreté & fluidité d'accès aux deux bases de données** : aucune famine de pool PostgreSQL (`DATABASE_URL`), aucun verrouillage ni course d'initialisation sur la double écriture des Watchlists (`_watchlist_user_lock` + `finance_warehouse.db` SQLite WAL), aucun micro-gel des flux SSE (`uvicorn --workers 1`) lors d'opérations SQLite synchrones (`asyncio.to_thread`), et respect du plafond navigateur de 6 connexions HTTP/1.1 par origine en suspendant les pollings dans les onglets masqués.

## 2. Décisions Validées (One-Way Doors)
- **Architecture d'URL (`/studio/[tool]`)** : Routes dédiées légères Next.js App Router (`/studio/finance`, `/studio/videos`, `/studio/presentations`, `/studio/components`, `/studio/visual-docs`, `/studio/pages`, `/studio/hermes`, `/studio/images`, `/studio/sounds`, `/studio/blogs`, `/studio/study`, `/studio/deepsearch`, `/studio/learn`) servies par `StudioStandaloneShell` sans charger `<ChatApp />` (`ADR-0011`).
- **Périmètre des outils** : Prise en charge dès le socle des **13 Studios autonomes** via un registre déclaratif unique (`STANDALONE_STUDIO_SPECS`).
- **Passerelle inter-onglets (`BroadcastChannel`)** : Communication directe même-origine via `BroadcastChannel("clair_cross_tab_v1")` avec accusé de réception (`ping_chat`/`ack_chat`) ciblant un unique onglet Tchat répondant (`targetResponderId`, priorité à l'onglet visible) et repli automatique (`/?handoff=1` avec charge utile éphémère consommée une seule fois) lorsqu'aucun onglet Tchat n'est actif.

## 3. Découpage & Suivi des Tranches
- [x] **T1 — Durcissement Concurrence Multi-Onglets Backend (Pool PostgreSQL, Threadpool SQLite WAL & Tests Parallèles)**
  `[Two-Way] · [Runtime] · [~140 lines / 3 files] · [Seams checked: Yes]`
- [x] **T2 — Socle Frontend Inter-Onglets : Registre `/studio/[tool]` & Bus Temps Réel `BroadcastChannel`**
  `[One-Way] · [Runtime] · [~320 lines / 4 files] · [Seams checked: Yes]`
- [x] **T3 — Route Dédiée Légère `app/studio/[tool]/page.tsx` & Shell Autonome Sans Tchat**
  `[One-Way] · [Runtime] · [~380 lines / 4 files] · [Seams checked: Yes]`
- [x] **T4 — Actions « Ouvrir dans un nouvel onglet ↗ » (`ToolsModal`, `FinanceModal`, `ChatToolActionCards`), Tests & Documentation**
  `[Two-Way] · [Runtime] · [~240 lines / 6 files] · [Seams checked: Yes]`

## 4. Journal de Preuves
- **T1 (Backend Concurrence & BDD)** :
  - Fichiers modifiés/créés : `backend/app/main.py` (`_engine_pool_kwargs` : `pool_size=12, max_overflow=24, pool_timeout=30` sur PostgreSQL), `backend/app/config.py` (dérivation automatique des origines HTTPS `:3443` à partir de `CORS_ORIGINS` lorsque `HTTPS_PORT` est actif), `scripts/lan.sh` (alignement SAN / `CORS_ORIGINS` sur `127.0.0.1` et `.local`), `backend/app/routers/finance.py` (`_watchlist_user_lock` 64 verrous striés + `asyncio.to_thread` sur les routes `async def` manipulant Watchlists/SQLite WAL), `backend/tests/test_multi_tab_concurrency.py`.
  - Exécution complète : `HTTPS_PROXY=http://127.0.0.1:9 HTTP_PROXY=http://127.0.0.1:9 backend/.venv/bin/python -m pytest -o pythonpath=backend backend/tests -q` -> **743 passed, 0 failed**.
- **T2, T3 & T4 (Frontend `/studio/[tool]`, Pont `BroadcastChannel`, Boutons UI & Documentation)** :
  - Fichiers créés/modifiés : `frontend/lib/studio-standalone-registry.ts`, `frontend/lib/cross-tab-bridge.ts`, `frontend/lib/use-cross-tab-chat-receiver.ts`, `frontend/app/studio/[tool]/page.tsx`, `frontend/components/studio-standalone-shell.tsx`, `frontend/components/studio-standalone-shell.module.css`, `frontend/components/chat-app.tsx`, `frontend/components/finance-modal.tsx`, `frontend/components/tools-modal.tsx`, `frontend/components/tools-modal.module.css`, `frontend/components/chat-tool-action-card.tsx`, `frontend/components/chat-tool-action-card.module.css`, `frontend/tests/cross-tab-bridge.test.mjs`, `docs/adr/0011-studios-autonomes-multi-onglets-et-pont-broadcast.md`, `GLOSSARY.md`, `HANDOFF.md`.
  - Exécutions vérifiées :
    - `npm --prefix frontend run typecheck` -> **0 error**
    - `cd frontend && ./node_modules/.bin/eslint -c eslint.config.mjs lib/studio-standalone-registry.ts lib/cross-tab-bridge.ts lib/use-cross-tab-chat-receiver.ts components/studio-standalone-shell.tsx "app/studio/[tool]/page.tsx" components/tools-modal.tsx components/chat-tool-action-card.tsx --max-warnings 0` -> **0 error, 0 warning** (cliquet respecté sans nouvelle erreur sur `chat-app.tsx` = `25` et `finance-modal.tsx` = `19`)
    - `npm --prefix frontend test` -> **68 passed, 0 failed**
    - `npm --prefix frontend run build` -> **PASS** (`next build` Turbopack OK, route dynamique `/studio/[tool]` compilée).

## 5. Prochaine Tranche
Aucune — plan terminé.
