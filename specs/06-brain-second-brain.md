# 06 — Deuxième Cerveau (Brain)

> Périmètre : `routers/brain.py` (58 routes sous `/api/brain`), `brain_vault.py`, `brain_index.py`, `brain_git.py`, `brain_jobs.py`, `brain_chunks.py`, `brain_semantic.py`, `brain_triage.py`, `brain_io.py`, `brain_srs.py`, `brain_gardener.py`, `brain_crystallize.py`, `brain_synthesis.py`, `brain_zoom.py`, `brain_knowledge.py`, `brain_html_export.py`.

## 1. Modèles de Stockage (`ADR-0016`, `ADR-0017`)

- **Source de vérité sur disque** : un coffre isolé par utilisateur `<brain_data_dir>/<safe_user_id>/` contenant les notes `.md` (frontmatter YAML), sous-dossiers, `assets/`, `exports/*.html` et `srs/state.json`. Aucune table `brain_*` dans PostgreSQL (seules `saved_videos` et `youtube_channels` sont lues pour `/from-saved-videos`).
- **Historique Git local (`brain_git.py`)** : dépôt `.git` par coffre avec commit automatique après mutation (`timeout=5s`, `stdin=DEVNULL`, validation stricte SHA `^[0-9a-f]{7,40}$`).
- **Index SQLite reconstructible (`<brain_data_dir>/brain_index.db`, WAL + `busy_timeout=15000`)** : `brain_notes`, `brain_notes_fts` (FTS5), `brain_tags`, `brain_links`, `brain_tasks`, `brain_patches`, `brain_embeddings`, `brain_jobs`, `brain_chunks`, `brain_chunks_fts` (FTS5), `brain_views`, `brain_zoom_cache`, `brain_knowledge_items`. Toutes les requêtes filtrent sur `user_id = ?`.

## 2. Contrats d'Endpoints (`/api/brain/*`, 100 % `current_user`)

| Catégorie | Endpoints principaux | Comportement clé |
| --- | --- | --- |
| Notes & Vues | `GET /tree`, `GET/POST /notes`, `GET /inbox`, `GET/PATCH/DELETE /notes/{id}`, `POST /notes/{id}/tasks/toggle`, `GET /notes/{id}/links`, `GET /daily`, `GET /briefing`, `GET /folder-table`, `PATCH /notes/{id}/property` | CRUD Markdown + tâches + propriétés frontmatter + vue tabulaire de dossier. |
| Git & Graphe | `GET /notes/{id}/history`, `GET /history/{sha}`, `POST /restore`, `GET /graph`, `GET /graph/impact/{id}`, `GET /orphans`, `POST /reindex` | Historique par note, restauration de révision, graphe de liens et réindexation complète depuis le disque. |
| Recherche & IA | `GET /search`, `POST /query`, `POST /ask`, `GET /notes/{id}/connections`, `POST /inline-ai` | Recherche hybride RRF 3 voies (FTS5 + TF-IDF + embeddings `text-embedding-004` via Vertex AI `:predict` en priorité, repli Gemini Developer API) et assistant contextuel. |
| Capture & Jobs | `POST /capture-express`, `.../confirm`, `.../async` (`202`), `GET /jobs`, `POST /jobs/{id}/retry` | Triage/enrichissement asynchrone par le worker `brain_jobs` (timeout 95 s) avec garde `sha256`. |
| I/O & Exports | `POST /notes/{id}/attach[-file|-url]`, `POST /import-file`, `POST /import-zip`, `GET /export-zip`, `GET /assets/{asset_name}`, `GET /notes/{id}/html`, `POST /format-html`, `POST /from-saved-videos` | Import/export Markdown/ZIP, OCR PDF/images via `vertex_ocr.py` en priorité (repli Mistral OCR / `pypdf`), pièces jointes locales et rendu HTML. |
| SRS & Savoir | `GET /srs`, `POST /srs/review`, `POST /notes/{id}/flashcards`, `POST /srs/quiz`, `GET /prerequisites`, `GET /notes/{id}/zoom[-summary]`, `/gardener*`, `/crystallize`, `/synthesize`, `/knowledge*` | Répétition espacée SM-2 (`srs.py`), tri topologique Kahn des prérequis, jardinier, cristallisation et synthèse multi-notes. |

## 3. Règles Métier & Cas Limites

- **Protection Path Traversal (`brain_vault.py`)** : `sanitize_user_id` et vérification `is_relative_to(vault_root)` systématiques sur tout chemin relatif ou `asset_name` → erreur `400` (`VaultPathError`) en cas de `../` ou sortie du coffre.
- **Capture asynchrone non destructive (`brain_jobs.py`)** : `/capture-express/async` persiste immédiatement la note brute (retourne `202`), puis le worker compare le `sha256` du fichier avant réécriture afin de ne jamais écraser une édition manuelle survenue entre-temps.
- **Bornes I/O & Assets** :
  - Upload unitaire (`/attach-file`, `/import-file`) plafonné à **40 MiB** (`MAX_IMPORT_FILE_BYTES`) de bout en bout (routeur et service `brain_io.py`).
  - Import ZIP plafonné à **500 fichiers** et **80 MiB décompressés** (`brain_io.py`).
  - `GET /api/brain/assets/{asset_name}` renvoie `X-Content-Type-Options: nosniff` et force `Content-Disposition: attachment` pour `.html`, `.htm` et `.svg`.
- **Reconstructibilité** : `POST /api/brain/reindex` reconstruit intégralement l'index SQLite depuis les fichiers `.md` du coffre sans perte de contenu.
- **Rendu scientifique & blocs dynamiques** : `brain-text-sanitizer` active `katex/contrib/mhchem` (`\ce{...}`) et `BrainLiveBlocks` rend en direct les blocs `query`, `calc` ainsi que les 7 schémas scientifiques inline (`clair-lewis`, `clair-molecule`, `clair-plot`, `clair-circuit`, `clair-geometry`, `mermaid`, `clair-svg`).
- **Mode Hors-Ligne Deuxième Cerveau** : en Mode Hors-Ligne, `GET /api/brain/search` court-circuite `maybe_cache_gemini_embeddings` et `embed_single_query_gemini` en `0 ms` pour exécuter instantanément (`< 15 ms`) la recherche hybride locale SQLite FTS5 + TF-IDF RRF ; `brain_jobs` utilise immédiatement `_heuristic_triage` local et conserve les jobs `url_capture` à l'état `pending` sans incrémenter `attempts` jusqu'au retour en ligne ; `brain_io` extrait les PDF via `pypdf` local sans appel OCR distant ; et `brain-html-katex.ts` n'injecte aucune feuille `<link>` CDN jsDelivr externe en mode hors-ligne.

## 4. Critères d'Acceptation Vérifiables

- [ ] Tout chemin contenant `../` dans `rel_path` ou `asset_name` retourne `400` (`VaultPathError`).
- [ ] `POST /api/brain/capture-express/async` retourne `202` immédiatement et n'écrase pas la note si son `sha256` a changé avant la fin du job.
- [ ] Un fichier `.svg` ou `.html` servi par `GET /api/brain/assets/{asset_name}` porte `X-Content-Type-Options: nosniff` et `Content-Disposition: attachment`.
- [ ] Un ZIP dépassant 500 fichiers ou 80 MiB décompressés est rejeté par `POST /api/brain/import-zip`.
- [ ] `POST /api/brain/reindex` réindexe une note modifiée sur disque sans perte et la rend immédiatement trouvable via `GET /api/brain/search`.
- [x] En Mode Hors-Ligne, `GET /api/brain/search` répond via FTS5 + TF-IDF sans aucun appel embedding externe, `brain_jobs` diffère `url_capture` en `pending` sans consommer `attempts`, et l'import PDF texte fonctionne localement via `pypdf`.
