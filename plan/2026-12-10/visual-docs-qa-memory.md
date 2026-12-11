# Plan — Documents Illustrés : Mémoire des Questions / Réponses & Détection de Questions Proches

- **Créé le** : 2026-12-10
- **Statut** : TERMINÉ

---

## 1. Demande & Objectif Vérifiable

**Demande utilisateur** :
> « sur un doc: sauver les questions et leurs réponses, et si une question est posée on check si y a pas déjà quelque chose de proche »

**Objectifs vérifiables** :
1. Chaque question posée sur un **Document Illustré** (tchat classique ou Mode Vocal Plein Écran) et sa réponse validée sont **automatiquement sauvegardées** sur le document (avec dédoublonnage si la même question est reposée, et limite propre `200` Q&R par document).
2. Lorsqu'une nouvelle question est posée sur ce document, le système **vérifie instantanément (< 10 ms, zéro appel IA payant)** si une question proche existe déjà :
   - **Très proche (`score ≥ 0.78`)** : renvoie immédiatement la réponse enregistrée (via le même flux SSE, donc lue aussitôt par le streaming TTS !) avec un badge indiquant la question d'origine + un bouton **« Régénérer avec l'IA »** (`bypass_qa_cache: true`).
   - **Proche (`0.42 ≤ score < 0.78`)** : proposée en suggestion cliquable dès la saisie au clavier et consultable dans la bibliothèque Q&R du document.
3. Dans la fiche détail d'un Document Illustré (`VisualDocModal`), une section **« Q&R enregistrées »** permet de consulter, rechercher, épingler, éditer ou supprimer les questions/réponses du document.

---

## 2. Deltas de Spécification (`specs/08-creative-studios-media.md`)

> Relire ce fichier depuis le disque après validation/édition utilisateur avant d'écrire les tests et le code, puis fusionner dans [specs/08-creative-studios-media.md](file:///home/chabert/Projets/tchataiperso/specs/08-creative-studios-media.md) une fois toutes les tranches vérifiées.

### `ADDED` — Table `visual_document_qas` (PostgreSQL + SQLite)
- Migration Alembic `0048_add_visual_doc_qa_memory.py` (révisant `0047_add_visual_doc_work_language`) + garde-fou idempotent dans `db_bootstrap.py`.
- Colonnes :
  - `id VARCHAR(36) PK`
  - `user_id VARCHAR(36) NOT NULL FK users.id ON DELETE CASCADE` (indexé)
  - `visual_doc_id VARCHAR(36) NOT NULL FK visual_documents.id ON DELETE CASCADE` (indexé)
  - `question TEXT NOT NULL`
  - `question_normalized TEXT NOT NULL`
  - `answer TEXT NOT NULL`
  - `model VARCHAR(160) NOT NULL DEFAULT ''`
  - `work_language VARCHAR(16) NOT NULL DEFAULT 'fr'`
  - `hit_count INTEGER NOT NULL DEFAULT 1`
  - `is_pinned BOOLEAN NOT NULL DEFAULT FALSE`
  - `created_at DATETIME NOT NULL`, `updated_at DATETIME NOT NULL`
- Cloisonnement strict : toutes les requêtes filtrent `VisualDocumentQA.user_id == user.id` ; en mode `move` de `share-family`, `user_id` des Q&R associées bascule vers le destinataire.
- Plafond : `MAX_QA_PER_VISUAL_DOC = 200` (éviction FIFO des plus anciennes non épinglées).

### `ADDED` — Moteur de Similarité & Persistance (`backend/app/visual_doc_qa.py`)
- `normalize_qa_question(text)` : normalisation NFKD, minuscules, suppression ponctuation, extraction des tokens significatifs (retrait stop-words FR/EN) et bigrammes.
- `score_question_similarity(query, candidate)` → `float` dans `[0.0, 1.0]` : score hybride combinant Jaccard sur tokens significatifs, Jaccard sur bigrammes et `SequenceMatcher` (tolérant aux variantes vocales et fautes de frappe).
- `find_similar_visual_doc_qas(db, user_id, doc_ids, query, *, work_language=None, min_score=0.40, limit=5)` : retourne les meilleures correspondances triées par score décroissant (`is_exact_match = score >= 0.78`).
- `save_visual_doc_qa(db, user_id, doc_id, question, answer, *, model, work_language)` : enregistre ou met à jour la Q&R existante si une question quasi-identique (`≥ 0.90`) existe déjà sur ce document.

### `ADDED` — Endpoints `/api/visual-docs/{doc_id}/qa*` & Intégration `POST /api/conversations/{id}/messages`
- `GET /api/visual-docs/{doc_id}/qa?q=...` (`current_user`) : liste les Q&R enregistrées sur le document (épinglées en premier, puis plus récentes ; filtrage par similarité/texte si `q` renseigné).
- `POST /api/visual-docs/{doc_id}/qa/search` (`current_user`) : recherche de questions proches (`{query, limit=5, min_score=0.38}`).
- `PATCH /api/visual-docs/{doc_id}/qa/{qa_id}` (`current_user`) : modifier `question`, `answer` ou `is_pinned`.
- `DELETE /api/visual-docs/{doc_id}/qa/{qa_id}` (`current_user`, `204`) : supprimer une Q&R.
- **`POST /api/conversations/{id}/messages`** (`CreateMessage`) :
  - Ajout de `bypass_qa_cache: bool = False`.
  - Si un document illustré est attaché, `bypass_qa_cache=False`, pas de pièces jointes/DeepSearch/multi-agent, et qu'une Q&R très proche (`score ≥ 0.78`, même `work_language`) est trouvée :
    - Incrémente `hit_count`, persiste les messages `user` + `assistant`, et diffuse la réponse immédiatement via le flux SSE standard (`meta` → `delta` → `done` avec `qa_cache_hit: {qa_id, visual_doc_id, original_question, score}`).
  - Sinon, après génération LLM réussie (`len(answer) >= 40` et sans erreur), appelle `save_visual_doc_qa(...)` sur le(s) document(s) illustré(s) attaché(s).

### `ADDED` — Interface Utilisateur (`VisualDocModal`, `ChatApp`, `ChatFocusDiscussionModal`)
- **Dans `VisualDocModal` (vue détail)** : bloc/onglet **« Q&R enregistrées (N) »** avec recherche locale, affichage de la question/réponse (Markdown + citations `[p. X]`), épinglage et suppression.
- **Dans `ChatApp` & `ChatFocusDiscussionModal`** :
  - Suggestions proches en direct (debounced 350 ms) lors de la saisie au clavier quand un document illustré est actif : cliquer sur une suggestion affiche instantanément la réponse enregistrée.
  - Bandeau discret sur les réponses issues du cache Q&R (*« Réponse déjà enregistrée sur ce document (92 %) »*) + bouton **« Régénérer avec l'IA »** (`bypass_qa_cache: true`).

### Critères d'Acceptation Vérifiables
- [ ] Après une réponse IA sur une conversation liée à un `VisualDocument`, la Q&R est persistée dans `visual_document_qas` et visible via `GET /api/visual-docs/{id}/qa`.
- [ ] Une question reformulée très proche (`score ≥ 0.78`) sur le même document renvoie la réponse sauvegardée sans appeler le LLM (`qa_cache_hit` présent dans `done`, `hit_count` incrémenté).
- [ ] Avec `bypass_qa_cache: true`, la question appelle le LLM et met à jour la Q&R sauvegardée.
- [ ] `POST /api/visual-docs/{id}/qa/search` renvoie les questions proches triées par pertinence ; l'accès croisé par un autre utilisateur renvoie `404`.
- [ ] L'UI `VisualDocModal` liste/épingle/supprime les Q&R et `ChatApp` / `ChatFocusDiscussionModal` affichent le bandeau cache + bouton « Régénérer avec l'IA ».

---

## 3. Décisions à Valider (One-Way Door)

1. **Nouvelle table SQL `visual_document_qas`** (migration Alembic `0048_add_visual_doc_qa_memory.py` + fallback `db_bootstrap.py`) — rétrocompatible, `ON DELETE CASCADE` sur `users` et `visual_documents`.
2. **Comportement sur question très proche (`score ≥ 0.78`)** :
   - **Option A (Recommandée)** : Réponse instantanée depuis la mémoire du document (lue immédiatement en vocal) + bandeau discret avec bouton **« Régénérer avec l'IA »** si l'utilisateur veut une nouvelle génération.
   - **Option B** : Ne jamais court-circuiter le LLM automatiquement — afficher uniquement des suggestions cliquables avant envoi.

---

## 4. Découpage & Suivi des Tranches

- [ ] **T1 — Schéma BDD (`0048`), moteur Sprout `visual_doc_qa.py`, routes `/api/visual-docs/{id}/qa*` & tests backend**
  `[One-Way] · [Runtime] · [~360 lines / 6 files + migration] · [Seams checked: Yes]`
  - Migration `0048_add_visual_doc_qa_memory.py`, `models.py` (`VisualDocumentQA`), `db_bootstrap.py`, `visual_doc_family.py` (mode `move`).
  - Création `backend/app/visual_doc_qa.py` (similarité hybride, recherche, sauvegarde/dédoublonnage).
  - Routes CRUD + search dans `routers/visual_docs.py` + schémas `schemas.py`.
  - Tests `backend/tests/test_visual_doc_qa.py`.

- [ ] **T2 — Intégration auto-sauvegarde & cache Q&R proche dans `routers/messages.py` + tests**
  `[Two-Way] · [Runtime] · [~120 lines / 3 files] · [Seams checked: Yes]`
  - Champ `bypass_qa_cache` dans `CreateMessage` (`schemas.py`).
  - Lookup Q&R très proche avant LLM + auto-sauvegarde post-réponse dans `routers/messages.py`.
  - Tests end-to-end SSE cache hit / bypass / auto-save dans `test_visual_doc_qa.py`.

- [ ] **T3 — Frontend : section « Q&R enregistrées » dans `VisualDocModal`, suggestions proches & bouton « Régénérer avec l'IA »**
  `[Two-Way] · [Runtime] · [~380 lines / 5 files] · [Seams checked: Yes]`
  - Fonctions & types API dans `frontend/lib/api.ts`.
  - Section Q&R dans `VisualDocModal` (liste, recherche, épinglage, suppression).
  - Suggestions proches debounced + bandeau `qa_cache_hit` + bouton « Régénérer avec l'IA » dans `ChatApp` et `ChatFocusDiscussionModal`.
  - Tests frontend + `tsc --noEmit` + `eslint` + fusion dans `specs/08-creative-studios-media.md` et `HANDOFF.md`.

---

## 5. Journal de Preuves

*(À renseigner à l'issue de chaque tranche vérifiée.)*

---

## 6. Prochaine Tranche

Attente de validation utilisateur sur la table `visual_document_qas` et le choix **Option A vs Option B**, puis exécution de **T1 → T2 → T3**.
