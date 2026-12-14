# Plan — Modules Activables / Désactivables par Utilisateur

- **Créé le** : 2026-12-14
- **Statut** : TERMINÉ

## 1. Demande & Objectif Vérifiable

Permettre à chaque utilisateur de **clAIr** d'activer ou de désactiver indépendamment les **16 modules/studios** de l'application depuis une liste à cases à cocher dans ses **Paramètres**.

### Critères de succès mesurables
1. Chaque compte stocke sa propre liste de modules désactivés (`users.disabled_modules`) sans impacter les autres utilisateurs (y compris au sein d'un même foyer).
2. Un module désactivé est **entièrement masqué** pour cet utilisateur :
   - absent de la boîte à outils (`ToolsModal`) et des raccourcis/menus de `ChatApp` ;
   - absent de la barre de navigation rapide dans `/studio/[tool]` ;
   - aucune alerte/requête automatique déclenchée au chargement (ex. pas de modale résultats/dividendes si `finance` est désactivé) ;
   - ses outils IA et commandes `/outil` ne sont plus exposés ni déclenchés dans le tchat (`chat_studio_agent`, `process_message_finance_inquiries`) ;
   - un accès direct par URL (`/studio/<slug>`) affiche un écran sobre *« Module désactivé »* avec un bouton de réactivation en 1 clic et un retour au tchat.
3. Désactiver un module **ne supprime aucune donnée** existante ; le réactiver restaure immédiatement l'accès complet.
4. Les comptes existants et les nouveaux comptes démarrent avec **tous les modules actifs** (`disabled_modules = []`).

---

## 2. Deltas de Spécification (`ADDED` / `MODIFIED` / `REMOVED`)

### Delta → `specs/01-auth-users-system.md`

- **MODIFIED — Modèle `users` (`User`)** :
  - Ajout de la colonne JSON `disabled_modules` (nullable en base pour compatibilité ascendante, normalisée en liste de chaînes `[]` par défaut) listant les identifiants canoniques des modules désactivés par l'utilisateur.
- **ADDED — Registre canonique des 16 modules activables (`user_modules.py`)** :
  - Liste blanche stricte de 16 slugs correspondant à `STANDALONE_STUDIO_SPECS` :
    - *Savoir & Notes* : `notes` (Deuxième Cerveau), `learn` (Cours & Formations), `visual-docs` (Documents Illustrés)
    - *Création* : `images` (Studio Image), `presentations` (Studio Présentations), `pages` (cLAIr Pages), `sounds` (Sons & Musique), `blogs` (Blogs d'actualité)
    - *Analyse & Marchés* : `finance` (Marchés Financiers), `deepsearch` (DeepSearch), `videos` (Mes Vidéos)
    - *Apprentissage & Dev* : `code` (Studio Code), `language` (Studio Langues), `components` (Mes Composants), `hermes` (Hermes Agent), `arena` (Arène de Réflexion)
  - Toute valeur inconnue transmise à `PATCH /api/settings` est rejetée avec `400 Bad Request`.
  - Les doublons sont dédupliqués et ordonnés selon l'ordre canonique.
- **MODIFIED — Contrats `GET /api/auth/session`, `GET /api/settings`, `PATCH /api/settings`** :
  - `user_json` (retourné par `GET /api/auth/session`, `POST /api/auth/login`, `POST /api/family/switch/{id}`) inclut `disabled_modules: list[str]`.
  - `GET /api/settings` retourne `disabled_modules: list[str]`.
  - `PATCH /api/settings` accepte le champ optionnel `disabled_modules: list[str] | None` (modifié uniquement par l'utilisateur pour son propre compte ; si omis/`null`, inchangé).
- **ADDED — Comportement UI Paramètres & Accès direct** :
  - `SettingsModal` affiche une section *« Modules actifs »* contenant la liste des 16 modules avec des **cases à cocher** regroupées par catégorie, plus deux actions rapides (*« Tout activer »* / *« Tout désactiver »*). La sauvegarde met à jour l'interface immédiatement sans rechargement.
  - Les catégories thématiques de `ToolsModal` devenues vides sont masquées ; le bloc *Composants épinglés* est masqué si `components` est désactivé.
  - Si `finance` est désactivé, `EarningsTodayAlertModal` n'est pas montée (0 requête `/api/finance/earnings-today` ni `/api/finance/dividends-upcoming`).
  - Sur `/studio/<slug>`, si le module résolu est dans `user.disabled_modules`, `StudioStandaloneShell` bloque le montage du studio et affiche un écran *« Module désactivé »* avec action *« Réactiver ce module »* (`PATCH /api/settings`) et *« Retour au tchat »*.
- **ADDED — Critères d'acceptation** :
  - [ ] `PATCH /api/settings` avec `{"disabled_modules": ["finance", "hermes"]}` persiste la sélection pour l'utilisateur courant sans affecter un autre compte, et `GET /api/auth/session` la reflète.
  - [ ] `PATCH /api/settings` avec un identifiant inconnu (ex. `["inexistant"]`) retourne `400`.
  - [ ] La migration Alembic `0051_add_user_disabled_modules` réussit en `upgrade` → `downgrade` → `upgrade`.

### Delta → `specs/02-chat-messages-context.md`

- **ADDED — Filtrage des outils IA & commandes slash selon `user.disabled_modules`** :
  - `detect_studio_tool_domains`, `parse_explicit_slash_command` et `stream_studio_tool_turn` reçoivent les `disabled_modules` de l'utilisateur courant.
  - Tout domaine d'outil correspondant à un module désactivé est exclu de la détection automatique et du jeu d'outils transmis au LLM (`finance` → outils Finance + `studio_finance` + `process_message_finance_inquiries` ; `images` → `studio_images` ; `sounds` → `studio_sound` ; `videos` → `studio_videos` ; `presentations` → `studio_presentations` ; `pages` → `studio_pages` ; `components` → `studio_components` ; `visual-docs` → `studio_visual_docs` ; `notes` → `studio_notes` ; `deepsearch` / `learn` / `blogs` / `hermes` → cibles `studio_workspace` correspondantes).
  - Une commande slash explicite visant un module désactivé (ex. `/finance`, `/bourse`, `/hermes`) n'est pas interceptée comme outil studio : le message suit le flux de tchat standard.
- **ADDED — Critères d'acceptation** :
  - [ ] Avec `finance` désactivé, un message demandant une analyse boursière ou `/finance AAPL` ne déclenche ni `detect_studio_tool_domains("finance")` ni `process_message_finance_inquiries`.
  - [ ] Les modules restés actifs continuent de fonctionner normalement dans le tchat (y compris les outils cœur non désactivables : mémoire, compétences, espaces, vocal/Jarvis).

---

## 3. Décisions Validées (One-Way Doors)

1. **Autonomie par utilisateur** : chaque utilisateur gère ses propres modules dans ses Paramètres (pas de verrouillage admin/parental requis).
2. **Stockage opt-out (`users.disabled_modules` JSON)** : garantit une rétrocompatibilité totale (tous les comptes existants gardent tout actif) et rend automatiquement visibles les futurs modules sans backfill.
3. **Masquage complet** : UI (boutons, menus, `ToolsModal`, barre `/studio/*`) + coupure des alertes auto + filtrage des outils/slash-commands IA + écran garde-fou sur accès direct `/studio/<slug>`.
4. **Conservation des données** : la désactivation ne détruit aucune donnée utilisateur.

---

## 4. Découpage & Suivi des Tranches

- [x] **T1a — Schéma DB (`0051`) & registre canonique `user_modules.py`**
  `[One-Way] · [Runtime] · [~140 lines / 4 files] · [Seams checked: Yes]`
  - Fichiers : `backend/migrations/versions/0051_add_user_disabled_modules.py` (nouveau), `backend/app/user_modules.py` (Sprout, nouveau), `backend/app/models.py`, `backend/app/db_bootstrap.py`.
  - Vérif : aller-retour Alembic `0051` (`upgrade` → `downgrade` → `upgrade`) + tests unitaires registre.

- [x] **T1b — Contrats API `session` & `/api/settings`**
  `[Two-Way] · [Runtime] · [~90 lines / 3 files] · [Seams checked: Yes]`
  - Fichiers : `backend/app/serializers.py`, `backend/app/schemas.py`, `backend/app/routers/settings.py`.
  - Vérif : `pytest backend/tests/test_settings.py`.

- [x] **T2 — Filtrage des outils Studio/Finance & slash commands dans le tchat**
  `[Two-Way] · [Runtime] · [~120 lines / 3 files] · [Seams checked: Yes]`
  - Fichiers : `backend/app/chat_studio_agent.py`, `backend/app/routers/messages.py`, `backend/tests/test_chat_studio_tools.py`.
  - Vérif : `pytest backend/tests/test_chat_studio_tools.py`.

- [x] **T3a — Registre frontend, Paramètres (checkboxes) & `ToolsModal`**
  `[Two-Way] · [Runtime] · [~240 lines / 5 files] · [Seams checked: Yes]`
  - Fichiers : `frontend/lib/user-modules.ts` (Sprout, nouveau), `frontend/lib/api.ts`, `frontend/components/settings-modules-section.tsx` (Sprout, nouveau), `frontend/components/settings-modules-section.module.css` (nouveau), `frontend/components/settings-modal.tsx`, `frontend/components/tools-modal.tsx`.
  - Vérif : `npx tsc --noEmit`, `npx eslint --max-warnings 0`, `node --test`.

- [x] **T3b — Masquage `ChatApp` (raccourcis, alertes auto) & garde `/studio/[tool]`**
  `[Two-Way] · [Runtime] · [~140 lines / 4 files] · [Seams checked: Yes]`
  - Fichiers : `frontend/components/chat-app.tsx`, `frontend/components/studio-standalone-shell.tsx`, `frontend/components/spatial-welcome-stage.tsx`, `frontend/components/spatial-command-palette.tsx`.
  - Vérif : `npx tsc --noEmit`, `npx eslint --max-warnings 0`, `node --test`.

- [x] **T4 — Fusion des specs & mise à jour `HANDOFF.md`**
  `[Two-Way] · [Static] · [~40 lines / 3 files] · [Seams checked: N/A]`
  - Fichiers : `specs/01-auth-users-system.md`, `specs/02-chat-messages-context.md`, `HANDOFF.md`.

---

## 5. Journal de Preuves

- **Backend (`T1a`, `T1b`, `T2`)** : `cd backend && PYTHONPATH=. .venv/bin/pytest tests/test_settings.py tests/test_chat_studio_tools.py tests/test_family.py -q` → `17 passed` (inclut persistance par utilisateur, rejet `400` sur module inconnu, aller-retour Alembic `0051` `upgrade → downgrade → upgrade`, filtrage slash commands & domaines IA tchat).
- **Frontend (`T3a`, `T3b`)** : `cd frontend && npx tsc --noEmit && npx eslint --max-warnings 0 lib/user-modules.ts lib/api.ts components/settings-modules-section.tsx components/settings-modal.tsx components/tools-modal.tsx components/spatial-welcome-stage.tsx components/spatial-command-palette.tsx components/studio-standalone-shell.tsx && npx eslint --quiet components/chat-app.tsx && node --test tests/user-modules.test.mjs tests/studio-controls-and-tools-list.test.mjs` → `0 erreur TS/ESLint`, `8/8 tests pass`.

---

## 6. Prochaine Tranche

Aucune — plan terminé.
