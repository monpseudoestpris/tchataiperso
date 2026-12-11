# 08 — Studios Créatifs, Médias & Shell Multi-Onglets

> Périmètre : `routers/pages.py`, `components.py`, `presentations.py`, `visual_docs.py`, `blogs.py`, `images.py`, `sounds.py`, `videos.py`, services associés, et `frontend/app/studio/[tool]/page.tsx`.

## 1. Modèles de Données (PostgreSQL + Disque)

Toutes les tables sont cloisonnées par `user_id` (`ON DELETE CASCADE`) :
- **Pages HTML** : `web_pages`, `web_page_versions` (`is_published`, `public_token`).
- **Composants Dynamiques (`ADR-0009`)** : `dynamic_components`, `dynamic_component_runs`.
- **Présentations (`ADR-0008`)** : `presentations`, `presentation_slides` (+ images sur disque `upload_dir`).
- **Documents Visuels (`ADR-0004`)** : `visual_documents`, `conversation_visual_docs`, `visual_document_qas` (`0048`, mémoire Q&R cloisonnée par `user_id` + `visual_doc_id`, plafond `200` Q&R/doc) (+ pages/figures compilées WebP et fichiers complémentaires dans `app_data_dir`).
- **Blogs personnels** : `blogs`, `blog_posts`.
- **Médias** : `generated_images`, `generated_sounds` (binaires dans `upload_dir`), `saved_videos`, `youtube_channels`.

## 2. Contrats d'Endpoints & Règles Métier

| Studio | Endpoints clés | Règles métier & Sécurité |
| --- | --- | --- |
| Pages HTML | 12 routes `/api/pages*` (`current_user`) + routes publiques `GET /p/{token}` et `GET /api/pages/public/{token}` | Seules routes publiques de données : exigent `is_published=True` ; servies avec `inject_sandbox_storage_shim` et `PUBLIC_PAGE_SANDBOX_CSP` (`frame-ancestors 'none'`, `form-action 'none'`, `img-src data: blob:`). |
| Composants Dynamiques | 19 routes `/api/components*` (`current_user`) | Exécution serveur hybride via connecteurs internes isolés par `user_id` (zéro exécution de code arbitraire) ; DAG strict avec profondeur récursive bornée à `MAX_SUBCOMPONENT_DEPTH = 2` ; UI HTML optionnelle passée par `sanitize_and_enhance_html`. |
| Présentations | 16 routes `/api/presentations*` (`current_user`), SSE `/generate-stream` & `/render-stream`, `/pdf`, `/html` | Export `/pdf` en `attachment` + `nosniff` ; `/html` inline protégé par `_INLINE_HTML_CSP` incluant `sandbox`, `form-action 'none'` et `frame-ancestors 'self'` (hors `download=True`). |
| Documents Visuels | 19 routes `/api/visual-docs*` (dont `GET /languages`, `POST /{id}/translate`, `POST /{id}/share-family`) + `GET /api/docs/{slug}/{asset_name}` (`current_user`) | Bornes strictes : `MAX_VISUAL_DOC_PAGES = 150`, `MAX_VISUAL_DOC_IMAGES = 100`, `MAX_OCR_BATCH_BYTES = 40 MiB`. Colonne `work_language` (`VARCHAR(16)`, défaut `'fr'`, liste fermée `fr/en/es/de/it/pt/nl/ja/zh/ar/auto`, `422` si inconnue) modifiable via `PATCH /api/visual-docs/{id}` ; pilote l'enrichissement Vision, la traduction intégrale du Markdown compilé (auto à l'ingestion si langue différente + à la demande via `POST /{id}/translate`, avec préservation garantie des balises `![...](/api/docs/...)` via `visual_doc_translate.py`), les synthèses de liens/compléments et les réponses IA (Tchat + Jarvis). `POST /{id}/share-family` restreint aux membres actifs du même `family_group_id` (`400`/`404` sinon) : mode `copy` (clonage disque sans symlinks + réécriture URLs `slug`/`doc_id`) et mode `move` (bascule `user_id` + purge `ConversationVisualDoc`). `/api/docs/{slug}/{asset_name}` valide `SLUG_RE`/`ASSET_NAME_RE` et filtre `VisualDocument.user_id == user.id`. `/supplementary-files/{link_id}` vérifie les **magic bytes** avant `inline` (sinon repli `attachment` + `application/octet-stream`) et pose `CSP: sandbox; default-src 'none'`. |
| Blogs | 12 routes `/api/blogs*` (`current_user`) | Déduplication URL/tracking/YouTube/sujets (`blog_dedup.py`) ; fetch HTML distant borné à **2 MiB** (`blog.py`). |
| Images | `/api/images*` (`current_user`), dont `POST /api/images/upscale`, `POST /api/images/svg`, `POST /api/images/comic/storyboard`, `POST /api/images/comic/render` | Génération Ideogram, OpenRouter et Google Cloud Vertex AI (dont **Nano Banana 3** `google/gemini-nano-banana-3` sur `locations/global` : résolutions `1K`–`8K`, plafond `30 MiB` en 4K/8K, transparence alpha native, niveaux `thinkingLevel`, Grounding Google Search, masques binaires stricts `BASE_IMAGE`/`MASK`, décomposition multi-calques RGBA `decompose_layers`, Upscale direct `2K`/`4K`/`8K` et SVG en calques `SVG_LAYERING` sans `IDEOGRAM_API_KEY`). Mode **BD & Storyboard** (`comic_studio.py`) : direction artistique BD moderne par défaut (`Do`/`Don't`), formats `strip-3`/`grid-4`/`page-6`/`single`, storyboard JSON éditable et compilation déterministe. SVG servis avec `_SVG_SAFE_CSP = "default-src 'none'; style-src 'unsafe-inline'; sandbox"` ; `nosniff` + `Cache-Control: no-store` ; suppression transactionnelle avec `.with_for_update()`. |
| Sons & Vidéos | `/api/sounds*`, `/api/videos*` (`current_user`) | Sons servis avec `nosniff` + `Cache-Control: no-store` et supprimés sous verrou `.with_for_update()` (unlink disque post-`commit`) ; bibliothèque de vidéos et chaînes YouTube par utilisateur. |

## 3. Shell Frontend Studios Autonomes (`ADR-0011`)

- Route unique Next.js `frontend/app/studio/[tool]/page.tsx` → `studio-standalone-shell.tsx` ouvrant chaque studio dans un onglet autonome.
- Slugs actifs : `notes` (Brain), `study` / `learn` (Cours), `language`, `code`, `visual-docs`, `images`, `presentations`, `pages`, `sounds`, `blogs`, `components`, `videos`.

## 4. Critères d'Acceptation Vérifiables

- [ ] `GET /p/{token}` sur une page non publiée (`is_published=False`) retourne `404` ; sur une page publiée, renvoie `Content-Security-Policy` incluant `sandbox` et `frame-ancestors 'none'`.
- [ ] Un graphe de Composants Dynamiques dépassant `MAX_SUBCOMPONENT_DEPTH = 2` ou contenant un cycle est rejeté à la validation.
- [ ] L'import d'un document visuel dépassant 150 pages ou 40 MiB d'OCR est rejeté (`400`/`413`).
- [ ] Un SVG servi via `/api/images*` inclut `_SVG_SAFE_CSP` (`sandbox`) et `X-Content-Type-Options: nosniff`.
- [ ] `GET /api/docs/{slug}/{asset_name}` retourne `404` pour un document appartenant à un autre utilisateur et `400` sur un slug/asset hors regex.
- [ ] `GET /api/presentations/{id}/html` (hors `download=true`) renvoie `Content-Security-Policy` incluant `sandbox` et `frame-ancestors 'self'`.
- [ ] Un fichier complémentaire de `visual_docs` dont les magic bytes ne correspondent pas au `mime_type` déclaré est forcé en `Content-Disposition: attachment` (`application/octet-stream`) avec `CSP: sandbox`.
- [ ] `POST /api/visual-docs` et `PATCH /api/visual-docs/{id}` valident `work_language` (`422` si hors liste), le persistent et injectent la directive de langue de travail (sauf mode `auto`) dans le contexte IA Tchat/Jarvis, l'enrichissement Vision et les synthèses de liens/compléments.
- [ ] `POST /api/visual-docs/{id}/translate` traduit l'intégralité du texte compilé et des légendes de figures sans perdre aucune balise WebP `/api/docs/...` (rejet `422` si `auto`).
- [ ] `POST /api/visual-docs/{id}/share-family` rejette (`404`/`400`) tout destinataire hors du même `family_group_id`, crée des copies indépendantes avec URLs réécrites en mode `copy`, et purge les `ConversationVisualDoc` de l'émetteur en mode `move`.
- [ ] Les Q&R sur un `VisualDocument` sont sauvegardées dans `visual_document_qas` (`GET/PATCH/DELETE /api/visual-docs/{id}/qa*`, `POST /qa/search`) et arbitrées en 2 étages (exact lexical ≥ 0.92 → petit modèle `web_search_decision_model` ≥ 0.80) avec `qa_cache_hit` + `bypass_qa_cache: true` sur `POST /api/conversations/{id}/messages`.
- [ ] `POST /api/images/comic/storyboard` et `POST /api/images/comic/render` valident le storyboard éditable, compilent les directives `Do`/`Don't` BD moderne et persistent la planche dans `GeneratedImage`.
- [ ] `google/gemini-nano-banana-3` est routé prioritairement sur Vertex AI `locations/global` et prend en charge `decompose_layers` (calques RGBA multiples), `POST /api/images/upscale` (`model="nano-banana-3"`, `2K`/`4K`/`8K`) et `POST /api/images/svg` (`engine="nano-banana-3"`, SVG sanitisé + `_SVG_SAFE_CSP`) sans `IDEOGRAM_API_KEY`.
