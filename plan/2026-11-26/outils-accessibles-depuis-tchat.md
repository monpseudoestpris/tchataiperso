# Plan : Accès Universel aux Outils & Studios depuis le Tchat

- **Créé le** : 2026-11-26
- **Statut** : TERMINÉ

## 1. Demande & Objectif Vérifiable
Rendre l'intégralité des outils, studios et bibliothèques de **cLAIr** (*Studio Présentations*, *cLAIr Pages & Apps*, *Marchés Financiers*, *Sons & Musique*, *Mes Vidéos YouTube*, *Studio Image / SVG / Upscale*, *Documents Illustrés*, *DeepSearch*, *Cours & Formations*, *Mode Réviser*, *Canvas Code*, *Blogs d'actualité*, *Conseil IA Multi-Agents*, *Hermes Agent*, *Espaces Thématiques*, *Souvenirs*, *Compétences*, *Mode Vocal Plein Écran*) directement accessibles et lançables depuis le tchat (en langage naturel et par autocomplétion `/`), avec ouverture automatique en direct (`SSE tool_action`) et carte d'action persistante dans les messages (`ChatToolActionCards`).

## 2. Décisions Validées (One-Way Doors)
- **Zéro migration SQL (Two-Way Door)** : diffusion temps réel via un événement SSE `tool_action` dédié (ouverture live unique sans réouverture parasite au rechargement d'historique) + persistance dans `messages.sources` (`provider = "clair_studio"`, schéma URI `clair-studio://...`).
- **Mode *Smart Studio Launch*** : création directe de plan/storyboard (`draft_plan`) pour *Studio Présentations* et de brouillon non publié pour *cLAIr Pages* avec ouverture immédiate du Studio sur la ressource créée ; ouverture pré-remplie (ou génération directe si clé active et demande explicite) pour *Sons & Musique*, *Studio Image* et *Blogs* ; consultation/ouverture directe pour tous les autres outils.
- **Palette clavier `/`** dans la zone de saisie du tchat en complément du routage en langage naturel.

## 3. Découpage & Suivi des Tranches
- [x] **T1 — Catalogue & Exécuteurs Backend des Outils Studio (`chat_studio_tools.py`, `tool_registry.py`, `context.py`)**
  `[Two-Way] · [Runtime] · [~450 lines / 3 files] · [Seams checked: Yes]`
- [x] **T2 — Orchestrateur d'Intention, Streaming SSE & Mode Démo (`chat_studio_agent.py`, `finance_chat_agent.py`, `routers/messages.py`)**
  `[Two-Way] · [Runtime] · [~320 lines / 3 files] · [Seams checked: Yes]`
- [x] **T3 — Composants UI Tchat : Cartes d'Action, Menu `/` & Modales (`chat-studio-dispatcher.ts`, `chat-tool-action-card.tsx`, modales)**
  `[Two-Way] · [Runtime] · [~430 lines / 6 files] · [Seams checked: Yes]`
- [x] **T4 — Câblage `chat-app.tsx`, Tests Automatisés E2E & Documentation (`api.ts`, `chat-app.tsx`, `tools-modal.tsx`, `GLOSSARY.md`)**
  `[Two-Way] · [Runtime] · [~240 lines / 4 files] · [Seams checked: Yes]`

## 4. Journal de Preuves
- **Backend `pytest` ciblé** (`cd backend && HTTPS_PROXY=http://127.0.0.1:9 HTTP_PROXY=http://127.0.0.1:9 .venv/bin/python -m pytest tests/test_chat_studio_tools.py tests/test_finance_chat_agent.py tests/test_hermes.py -q`) : `23 passed, 0 failed`.
- **Backend `pytest` complet** (`cd backend && HTTPS_PROXY=http://127.0.0.1:9 HTTP_PROXY=http://127.0.0.1:9 .venv/bin/python -m pytest -q`) : `699 passed, 0 failed`.
- **Frontend `typecheck`** (`cd frontend && npm run typecheck`) : `0 error`.
- **Frontend `eslint` ciblé** (`cd frontend && npx eslint components/chat-tool-action-card.tsx components/presentation-studio-modal.tsx components/video-library-modal.tsx components/tools-modal.tsx lib/chat-studio-dispatcher.ts lib/api.ts --max-warnings 0`) : `0 error, 0 warning`.
- **Frontend `test`** (`cd frontend && npm test`) : `42 passed, 0 failed`.
- **Frontend `build`** (`cd frontend && npm run build`) : `next build` Turbopack OK (`0 error`).

## 5. Prochaine Tranche
Aucune — toutes les tranches (`T1` à `T4`) sont vérifiées et terminées.
