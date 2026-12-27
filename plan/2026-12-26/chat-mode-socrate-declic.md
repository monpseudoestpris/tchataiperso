# Plan — Mode « Socrate · Le Déclic » dans les Tchats du Studio Cours

- **Créé le** : 2026-12-26
- **Statut** : TERMINÉ

## 1. Demande & Objectif Vérifiable
Faire évoluer le mode **Socrate** du Hub de Chats du Studio Cours (`ChatPersonasPanel`) en sas d'entrée pédagogique **avant le cours (« Le Déclic »)** :
1. **Amorce automatique** à l'ouverture d'un fil Socrate vide (énigme concrète, courte et contre-intuitive, zéro jargon).
2. **Boutons de réponse rapide (*quick replies*)** sous le premier message (3 pistes intuitives + *« Franchement, aucune idée 🤷 »*), persistés en base, avec champ texte libre toujours actif.
3. **Arc guidé en 4 temps** (Accroche → Dédramatisation + choc doux → Mini-indice guidé → Pont vers le cours & vocabulaire officiel) avec indicateur d'étape et sortie rapide si l'élève est pressé.
4. **Porte de sortie explicite** au Tour 4 vers **Ouvrir le cours**, **Continuer avec Le Professeur** ou **Nouvelle énigme**.

## 2. Décisions à Valider (One-Way Doors)
1. **Évolution de `socrates` en place** (recommandé, 4 onglets ordonnés `Socrate` → `Le Professeur` → `Feynman` → `Le Coach`, zéro changement de contrainte `CHECK` sur `fb_chat_sessions.persona`) vs ajout d'un 5ᵉ onglet `declic`.
2. **Migration Alembic additive `0060_add_chat_message_quick_replies.py`** : ajout d'une colonne nullable `quick_replies_json` (`JsonDocument`, défaut `NULL`) sur `fb_chat_messages` pour persister les boutons de réponse rapide au rechargement.

## 3. Deltas de Spécification (`specs/07-learning-studios.md`)

### ADDED
- **Endpoint d'amorce Socrate (`POST /api/flashback/chats/{session_id}/opener`)** : génère et persiste de façon idempotente le premier message d'énigme contre-intuitive et un tableau de 3 à 4 `quick_replies` (incluant une option décomplexée *« Franchement, aucune idée 🤷 »*) pour une session `persona == "socrates"` cloisonnée `user_id` (`404` croisé, `400` hors Socrate, `503 OFFLINE_MODE` hors-ligne, fallback déterministe en mode démo ou thème sans cours).
- **Colonne `fb_chat_messages.quick_replies_json` (`0060`)** : stockage JSON nullable des propositions cliquables associées à un message assistant, exposé sous `quick_replies` dans `GET /api/flashback/chats/{session_id}/messages`.
- **Suivi d'arc 4 temps (`socrates_progress`)** : objet `{ current_turn: 1..4, max_turns: 4, stage_label: str, bridge_ready: bool }` retourné par `GET .../messages` et dans l'événement SSE `verified` sur les sessions Socrate ; `bridge_ready` passe à `true` dès le Tour 4 (3 réponses de l'élève).
- **UX Socrate (`ChatPersonasPanel` + `chatStreamsStore`)** : déclenchement automatique et anti-race de l'amorce sur fil Socrate vide (en ligne uniquement), affichage des pilules `quick_replies` sous le message d'ouverture avant la première réponse, bandeau de progression `Étape X/4`, et carte de sortie 1-clic (*Ouvrir le cours* / *Continuer avec Le Professeur* / *Nouvelle énigme*) dès `bridge_ready`.

### MODIFIED
- **Persona `socrates` (`personas_chat.py`)** : passage d'un mode ping-pong passif au mode **Socrate · Le Déclic** en 4 temps (zéro jugement, 4–5 phrases max, 1 seule question, zéro jargon en Tours 1–3, introduction du vocabulaire officiel ancré `[CODE]` et pont vers le cours au Tour 4, déblocage immédiat si l'élève demande directement la réponse).
- **Ordre des onglets du Hub de Chats (`ChatPersonasPanel.tsx`)** : ordre chronologique pédagogique `Socrate` → `Le Professeur` → `Feynman` → `Le Coach`.

### REMOVED
- Aucun contrat existant supprimé ; les sessions et messages historiques restent 100 % lisibles.

## 4. Découpage & Suivi des Tranches
- [x] **T1 — Schéma DB & Moteur Backend Socrate** (`0060_add_chat_message_quick_replies.py`, `models_learning.py`, `db_bootstrap.py`, `socrates_opener.py`, `personas_chat.py`, `chat_router.py`, `test_flashback_socrates_mode.py`)
  `[One-Way (migration additive)] · [Runtime] · [~320 lines / 6 files] · [Seams checked: Yes (test_flashback_t3c_chat_studio.py)]`
- [x] **T2 — Store Frontend, Quick Replies, Progression & Pont vers le Cours** (`chatStreamsStore.ts`, `ChatPersonasPanel.tsx`, `ChatPersonasPanel.module.css`, `StudioShell.tsx`, `flashback-socrates-chat.test.mjs`)
  `[Two-Way] · [Runtime] · [~280 lines / 4 files] · [Seams checked: Yes (flashback-studio.test.mjs)]`
- [x] **T3 — Vérification Finale, Merge `specs/07-learning-studios.md` & `HANDOFF.md`**
  `[Two-Way] · [Static] · [~40 lines / 2 files] · [Seams checked: N/A]`

## 5. Journal de Preuves
- **T1** : `cd backend && .venv/bin/python -m pytest tests/test_flashback_socrates_mode.py tests/test_flashback_t3c_chat_studio.py` → `10 passed`.
- **T2** : `cd frontend && npm run typecheck && npx eslint --max-warnings 0 components/flashback/ChatPersonasPanel.tsx components/flashback/StudioShell.tsx lib/flashback/chatStreamsStore.ts && node --test tests/flashback-socrates-chat.test.mjs tests/flashback-studio.test.mjs` → `tsc` 0 erreur, `eslint` 0 erreur/0 warning, `7/7 pass`.

## 6. Prochaine Tranche
Aucune — plan terminé et fusionné dans `specs/07-learning-studios.md`.
