# 08 — Studios Créatifs, Médias & Shell Multi-Onglets

> Périmètre : `routers/pages.py`, `components.py`, `presentations.py`, `visual_docs.py`, `blogs.py`, `images.py`, `sounds.py`, `videos.py`, services associés, et `frontend/app/studio/[tool]/page.tsx`.

## 1. Modèles de Données (PostgreSQL + Disque)

Toutes les tables sont cloisonnées par `user_id` (`ON DELETE CASCADE`) :
- **Pages HTML** : `web_pages`, `web_page_versions` (`is_published`, `public_token`).
- **Composants Dynamiques (`ADR-0009`)** : `dynamic_components`, `dynamic_component_runs`.
- **Présentations (`ADR-0008`)** : `presentations`, `presentation_slides` (+ images sur disque `upload_dir`).
- **Documents Visuels (`ADR-0004`)** : `visual_documents`, `conversation_visual_docs` (+ pages/figures compilées WebP et fichiers complémentaires dans `app_data_dir`).
- **Blogs personnels** : `blogs`, `blog_posts`.
- **Médias** : `generated_images`, `generated_sounds` (binaires dans `upload_dir`), `saved_videos`, `youtube_channels`.

## 2. Contrats d'Endpoints & Règles Métier

| Studio | Endpoints clés | Règles métier & Sécurité |
| --- | --- | --- |
| Pages HTML | 12 routes `/api/pages*` (`current_user`) + routes publiques `GET /p/{token}` et `GET /api/pages/public/{token}` | Seules routes publiques de données : exigent `is_published=True` ; servies avec `inject_sandbox_storage_shim` et `PUBLIC_PAGE_SANDBOX_CSP` (`frame-ancestors 'none'`, `form-action 'none'`, `img-src data: blob:`). |
| Composants Dynamiques | 19 routes `/api/components*` (`current_user`) | Exécution serveur hybride via connecteurs internes isolés par `user_id` (zéro exécution de code arbitraire) ; DAG strict avec profondeur récursive bornée à `MAX_SUBCOMPONENT_DEPTH = 2` ; UI HTML optionnelle passée par `sanitize_and_enhance_html`. |
| Présentations | 16 routes `/api/presentations*` (`current_user`), SSE `/generate-stream` & `/render-stream`, `/pdf`, `/html` | Export `/pdf` en `attachment` + `nosniff` ; `/html` inline protégé par `_INLINE_HTML_CSP` incluant `sandbox`, `form-action 'none'` et `frame-ancestors 'self'` (hors `download=True`). |
| Documents Visuels | 16 routes `/api/visual-docs*` + `GET /api/docs/{slug}/{asset_name}` (`current_user`) | Bornes strictes : `MAX_VISUAL_DOC_PAGES = 150`, `MAX_VISUAL_DOC_IMAGES = 100`, `MAX_OCR_BATCH_BYTES = 40 MiB`. `/api/docs/{slug}/{asset_name}` valide `SLUG_RE`/`ASSET_NAME_RE` et filtre `VisualDocument.user_id == user.id`. `/supplementary-files/{link_id}` vérifie les **magic bytes** avant `inline` (sinon repli `attachment` + `application/octet-stream`) et pose `CSP: sandbox; default-src 'none'`. |
| Blogs | 12 routes `/api/blogs*` (`current_user`) | Déduplication URL/tracking/YouTube/sujets (`blog_dedup.py`) ; fetch HTML distant borné à **2 MiB** (`blog.py`). |
| Images | `/api/images*` (`current_user`) | Génération Ideogram / prompt IA ; SVG servis avec `_SVG_SAFE_CSP = "default-src 'none'; style-src 'unsafe-inline'; sandbox"` ; `nosniff` + `Cache-Control: no-store` ; suppression transactionnelle avec `.with_for_update()`. |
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
