# Plan — Sujets Récurrents en Mémoire & Accueil Personnalisé

- **Créé le** : 2026-12-15
- **Statut** : EN PAUSE *(attente validation du plan, des One-Way Doors et des deltas de spécification avant implémentation)*
- **Domaine de spec impacté** : [specs/02-chat-messages-context.md](file:///home/chabert/Projets/tchataiperso/specs/02-chat-messages-context.md)

---

## 1. Demande & Objectif Vérifiable

**Intention utilisateur :**
Dans la zone **Mémoire** (où sont déjà enregistrés les souvenirs et préférences de l'utilisateur), détecter et conserver automatiquement les **sujets récurrents qui l'intéressent** (ex. s'il pose souvent des questions sur *Path of Exile 2*), lui permettre de les consulter/gérer, et les **prendre en compte dans l'expérience** : notamment via une **formule d'accueil personnalisée** (clin d'œil sur ses sujets du moment, suggestions dédiées sur l'écran d'accueil) et dans le contexte de ses conversations.

**Critères de succès mesurables :**
1. Au fil des échanges (quand `auto_memory_enabled = true`), les sujets spécifiques abordés sont repérés **sans appel LLM supplémentaire** (dans le même passage que `memory_agent.py`) et comptabilisés par utilisateur.
2. Un sujet isolé (1 seule mention) reste en observation silencieuse et ne pollue pas l'accueil ; il devient **sujet récurrent actif** dès **2 mentions** (ou s'il est ajouté/épinglé manuellement).
3. Dans le panneau **Mémoire & contexte → Mes souvenirs**, l'utilisateur voit ses **Centres d'intérêt récurrents** (libellé, catégorie, compteur `×N`), peut en ajouter un manuellement, l'épingler, le masquer/supprimer (un sujet masqué ne revient plus), ou lancer une **rétro-analyse de son historique** en 1 clic.
4. Sur l'écran d'accueil (`SpatialWelcomeStage`), la formule d'accueil et des pistes de démarrage rapides s'adaptent aux sujets récurrents actifs (ex. clin d'œil *Path of Exile 2*), avec possibilité de rafraîchir la formule et repli instantané si aucun sujet actif ou mode démo.
5. Les sujets récurrents actifs (top 8) sont injectés de façon concise dans le contexte LLM (`build_context`), en respectant le curseur de créativité (ignorés à `<= 0.05` sauf demande mémoire explicite) et le cloisonnement strict `user_id`.

---

## 2. Deltas de Spécification (`specs/02-chat-messages-context.md`)

> **Editable-in-Loop** : vous pouvez éditer cette section directement sur disque avant validation. Elle sera fusionnée dans `specs/02-chat-messages-context.md` une fois toutes les tranches vertes.

### ADDED
- **Modèle `user_interests` (PostgreSQL, migration `0053`)** : stocke les sujets récurrents par utilisateur (`id`, `user_id` FK `CASCADE`, `slug` normalisé unique par utilisateur, `label`, `category`, `mention_count`, `score` pondéré par récence, `pinned`, `muted`, `source` `auto|manual`, `last_seen_at`, `created_at`, `updated_at`). Plafond de 50 centres d'intérêt actifs par utilisateur.
- **Endpoints `/api/memories/interests*` & `/api/memories/welcome`** (tous authentifiés `current_user`, isolés par `user_id`, `404` en accès croisé) :
  - `GET /api/memories/interests` : liste triée par `pinned DESC, score DESC` (paramètre optionnel `include_muted=false`).
  - `POST /api/memories/interests` : ajout manuel (`source="manual"`, actif immédiatement).
  - `PATCH /api/memories/interests/{id}` : modifier `label`, `category`, `pinned`, `muted`.
  - `DELETE /api/memories/interests/{id}` : suppression définitive.
  - `POST /api/memories/interests/backfill` : analyse les titres, thèmes et mots-clés des conversations récentes (≤ 100) pour initialiser les sujets récurrents existants.
  - `GET /api/memories/welcome` : retourne une formule d'accueil personnalisée (`greeting`, `subtitle`, `topic_suggestions`, `based_on_interests`) appuyée sur les sujets récurrents actifs, avec cache TTL (6 h) par utilisateur, paramètre `?refresh=true`, et repli local déterministe si aucun sujet actif ou `DEMO_MODE=true`.
- **Règles métier — Sujets récurrents & Accueil** :
  - **Seuil anti-bruit** : un sujet détecté automatiquement n'est promu « actif » (affiché en accueil et injecté dans le contexte) qu'à partir de `mention_count >= 2` (ou `pinned=true` / `source="manual"`).
  - **Respect du mode pause & masquage** : si `auto_memory_enabled=false`, aucune détection automatique n'est enregistrée ; un sujet marqué `muted=true` n'est jamais réactivé automatiquement ni utilisé dans l'accueil.

### MODIFIED
- **`memory_agent.py` (`process_memory_turn`)** : étend le prompt existant pour retourner un champ JSON optionnel `"topics": [{"label": "...", "category": "..."}]` (0 à 2 sujets spécifiques par tour, sans appel LLM additionnel) et synchronise `user_interests`. L'événement SSE `done` transmet `interests` mis à jour.
- **`context.py` (`build_context`)** : injecte de façon concise le top 8 des centres d'intérêt actifs à la suite des souvenirs personnels (soumis à la même règle de créativité `<= 0.05`).

### REMOVED
- Aucune suppression de comportement existant (`memories` conserve intégralement son schéma, ses routes et son plafond de 100 souvenirs).

---

## 3. Décisions à Valider (One-Way Doors)

| # | Décision | Option recommandée | Alternatives | Statut |
| --- | --- | --- | --- | --- |
| **D1** | Stockage des sujets récurrents | **Table dédiée `user_interests` (migration `0053`)** avec compteurs, récence, `pinned` et `muted` (ne pollue pas les 100 souvenirs manuels) | Stocker des chaînes préfixées dans la table `memories` existante | ⏳ À valider |
| **D2** | Génération de la formule d'accueil | **Hybride** : petit modèle (`gemini-3.5-flash-lite`) caché 6 h par utilisateur pour un clin d'œil naturel et varié + repli instantané sur templates locaux si `DEMO_MODE` ou erreur | 100 % templates locaux déterministes (0 appel LLM) | ⏳ À valider |
| **D3** | Intégration sur l'écran d'accueil (`SpatialWelcomeStage`) | **Formule d'accueil personnalisée** (titre/sous-titre) + **puces rapides cliquables** sur les top sujets récurrents (ex. *Path of Exile 2*) tout en gardant les 4 cartes Bento stables | Remplacer directement 1 ou 2 des 4 cartes Bento par des cartes de sujets | ⏳ À valider |

---

## 4. Découpage & Suivi des Tranches

- [ ] **T1 — Modèle DB & Migration `0053` (`user_interests`)**
  `[One-Way] · [Runtime] · [~120 lines / 3 files] · [Seams checked: Yes]`
  - `backend/app/models.py` : ajout du modèle ORM `UserInterest` (`UNIQUE(user_id, slug)`, index `user_id`).
  - `backend/migrations/versions/0053_add_user_interests.py` : migration Alembic réversible (`upgrade` / `downgrade`).
  - `backend/app/db_bootstrap.py` : création idempotente pour le mode SQLite local.
  - Vérification : aller-retour Alembic + tests d'unicité/cascade.

- [ ] **T2 — Moteur Sprout `user_interests.py`, Détection `memory_agent.py` & Contexte LLM**
  `[Two-Way] · [Runtime] · [~320 lines / 4 files] · [Seams checked: Yes]`
  - Nouveau module Sprout `backend/app/user_interests.py` : normalisation slug, upsert + décroissance temporelle, seuil `>= 2`, backfill depuis les conversations récentes, génération de la formule d'accueil (`build_personalized_welcome` + cache TTL 6 h + fallback déterministe).
  - `backend/app/memory_agent.py` : extraction optionnelle `"topics"` dans `MEMORY_AGENT_PROMPT` + appel `record_detected_interests` dans `process_memory_turn` (zéro régression sur `backend/tests/test_memory_agent.py`).
  - `backend/app/context.py` & `backend/app/routers/messages.py` : injection concise des top 8 sujets actifs dans `build_context` et diffusion dans l'événement SSE `done`.
  - Vérification : `backend/tests/test_user_interests.py` + `backend/tests/test_memory_agent.py`.

- [ ] **T3 — Endpoints API `/api/memories/interests*` & `/api/memories/welcome`**
  `[One-Way] · [Runtime] · [~180 lines / 3 files] · [Seams checked: Yes]`
  - `backend/app/schemas.py` : schémas `CreateUserInterest`, `UpdateUserInterest`.
  - `backend/app/routers/memories.py` : routes CRUD `interests`, `POST /api/memories/interests/backfill`, `GET /api/memories/welcome`.
  - Vérification : tests API isolation `user_id` (`404`), plafonds, `muted`/`pinned`, `backfill`, `welcome` (`refresh=true` & fallback).

- [ ] **T4 — Interface : Section « Centres d'intérêt » dans Mémoire & Accueil Personnalisé**
  `[Two-Way] · [Runtime] · [~350 lines / 5 files] · [Seams checked: Yes]`
  - Nouveau composant Sprout `frontend/components/memory-interests-section.tsx` (+ `.module.css`) intégré dans l'onglet *Mes souvenirs* du panneau *Mémoire & contexte* (liste des sujets récurrents + compteurs `×N`, Épingler / Masquer / Supprimer, ajout manuel, bouton *Analyser mon historique*).
  - `frontend/lib/api.ts` : types et helpers API (`UserInterest`, `PersonalizedWelcome`).
  - `frontend/components/spatial-welcome-stage.tsx` (+ `.module.css`) : affichage de la formule d'accueil personnalisée (avec bouton discret de rafraîchissement) et des pistes rapides sur les sujets récurrents (respect `prefers-reduced-motion`, zéro `transition: all`).
  - `frontend/components/chat-app.tsx` : chargement au démarrage, synchronisation SSE `done`, câblage vers le panneau Mémoire et `SpatialWelcomeStage`.
  - Vérification : `npx tsc --noEmit`, `npx eslint --max-warnings 0`, `frontend/tests/spatial-23c-ui.test.mjs`, nouveau `frontend/tests/user-interests.test.mjs`.

---

## 5. Journal de Preuves

*(À renseigner au fur et à mesure de la validation de chaque tranche.)*

---

## 6. Prochaine Tranche

Attente de validation utilisateur sur les décisions **D1–D3** et les deltas de spécification, puis démarrage sur **T1**.
