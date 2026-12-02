# ADR 0016 — Deuxième Cerveau (`/studio/notes`) : Coffre Markdown/YAML sous Git, Index SQLite WAL/FTS5/Hybride et Politique Patch-Only

- **Statut** : Accepté
- **Date** : 2026-12-01

## Contexte
cLAIr dispose d'une mémoire de préférences utilisateur (`Memory` / `/api/memories`, limitée à 100 entrées injectées dans le prompt système) et de studios autonomes (`ADR-0011`, `ADR-0015`). Le besoin est de doter l'utilisateur d'un véritable **Deuxième Cerveau** souverain, local-first et IA-natif, combinant l'organisation Carnets/Tags/Tâches de Joplin, les liens bidirectionnels typés, YAML frontmatter, requêtes Dataview et graphe d'Obsidian, et la spatialité / capture rapide de OneNote (JSON Canvas 1.0).

## Décisions
1. **Séparation stricte Mémoire IA vs Deuxième Cerveau** : la table `Memory` reste dédiée au contexte implicite de l'assistant. Le Deuxième Cerveau est un coffre (*Vault*) déterministe, éditable à la main et versionné, strictement isolé par `user_id` sous `BRAIN_DATA_DIR/<user_id>/` (volume dédié `brain_data:/app/brain_data` en Docker).
2. **Source de vérité sur disque + Git automatique** :
   - Les notes sont stockées en Markdown pur (`*.md`) avec en-tête **YAML frontmatter** typé (`id`, `title`, `status` épistémique `seed|sprout|evergreen|archive`, `type`, `tags`, `date`, `order`, `kanban_column`, `project`, `source_conversation_id`, `source_message_id`, `relations`).
   - Les surfaces spatiales utilisent le format ouvert **JSON Canvas 1.0** (`*.canvas`).
   - Chaque coffre utilisateur est un dépôt Git local initialisé automatiquement (`brain_git.py`) enregistrant des snapshots sur sauvegarde, cristallisation et application de patchs IA (repli gracieux si `git` est indisponible).
3. **Double indexation reconstructible (`brain_index.db`, SQLite WAL)** :
   - Sur le modèle d'`ADR-0001`, un index SQLite WAL dédié regroupe `brain_notes`, `brain_notes_fts` (FTS5 unicode61), `brain_tags`, `brain_links` (liens `[[Note]]`, `[[Note|Alias]]`, `[[Note::relation]]`), `brain_tasks`, `brain_patches` et `brain_embeddings`.
   - Cet index est un cache 100 % reconstructible depuis les fichiers `.md` sur disque.
   - La recherche sémantique combine des embeddings API mis en cache par hash SHA-256 et un repli 100 % local TF-IDF/cosinus (`scikit-learn` + `numpy`), fusionnés avec FTS5 par **Reciprocal Rank Fusion (RRF)**.
4. **Politique Patch-Only pour l'IA & Zéro `eval`** :
   - L'IA ne réécrit jamais silencieusement une note existante. Toute édition proposée par le Jardinier ou l'assistant crée un **Patch** (`diff_unified` + `original_sha256`) validable en 1 clic par l'utilisateur.
   - Les blocs dynamiques `query` (Dataview) et `calc` (tableur léger) sont compilés via un parseur DSL SQL paramétré et un évaluateur AST strict sans `eval`/`exec`.
5. **Éditeur hybride Live Preview** : réutilisation de **CodeMirror 6** (`@codemirror/lang-markdown`, `@codemirror/view`, déjà présent via `ADR-0015`) pour un rendu en direct des titres, callouts, cases à cocher et liens typés `[[...]]` sans double panneau obligatoire.

## Conséquences
- **Positives** : souveraineté totale des données (un dossier de `.md` + `.canvas` récupérable à tout moment), zéro verrou propriétaire, zéro dépendance Python lourde supplémentaire, isolation stricte multi-utilisateurs et sécurité anti-traversal/anti-RCE.
- **Contraintes** : toute mutation de fichier dans le coffre doit passer par `brain_vault.py` (validation canonique de chemin + écriture atomique) suivie d'une réindexation ciblée dans `brain_index.py`.
