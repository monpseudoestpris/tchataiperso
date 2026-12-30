# 00 — Architecture Globale & Invariants Techniques

> Source de vérité déclarative de l'existant (`tchataiperso` / **clAIr**). Décisions détaillées dans `docs/adr/0001` à `0018`.

## 1. Stack & Topologie des Services

Déploiement Docker Compose (`compose.yaml`) composé de 5 services (tous liés à `127.0.0.1` par défaut ; `clair-web` optionnellement sur `0.0.0.0` via `--lan`) :

| Service | Rôle | Technologie | Port local | Persistance |
| --- | --- | --- | --- | --- |
| `clair-web` | Interface utilisateur + proxy `/api/*` & `/p/*` | Next.js (`standalone`), React, TypeScript, TradingView Lightweight Charts v5 | `3001` | Aucune |
| `clair-api` | API REST/SSE, orchestration IA, workers | FastAPI, SQLAlchemy, Python 3.12+ | `8001` | Volumes `uploads_data`, `finance_data`, `brain_data`, `./data/books_backups`, `./data/writing_vault`, montage `:ro` `/app/local_docs/bourse` |
| `clair-db` | Base relationnelle principale | PostgreSQL 17 Alpine | Interne (`5432`) | Volume `postgres_data` |
| `clair-searxng` | Métamoteur de recherche web privé | SearXNG | `8080` | `searxng/settings.yml` (RO) |
| `clair-hermes` | Passerelle agent autonome (Gateway) | Hermes Gateway + client MCP | `8642` | Volume `hermes_data` |

Mode local sans Docker supporté via SQLite (`PRAGMA foreign_keys=ON`, `journal_mode=WAL`) + Next.js dev.

## 2. Stockage & Flux de Données

L'application utilise un stockage **hybride multi-moteurs** (`ADR-0001`, `ADR-0016`) :
1. **PostgreSQL (`clair-db`)** : données transactionnelles et multi-utilisateurs (`users`, `auth_sessions`, `conversations`, `messages`, `memories`, `skills`, `attachments`, `arena_*`, `fb_*`, `courses*`, `language_*`, `code_*`, `web_pages`, `dynamic_components`, `presentations`, `visual_documents`, `blogs`, `finance_watchlists`, `finance_saved_screeners`, `finance_backtest_strategies`, etc.). Pool SQLAlchemy : `pool_size=12`, `max_overflow=24`, `pool_timeout=30`.
2. **Entrepôt Finance SQLite WAL (`finance_warehouse.db` dans `FINANCE_DATA_DIR`)** : 27 tables (séries EOD, fondamentaux, snapshots screener `METRICS_SCHEMA_VERSION = 13`, historique annuel calculé `ANNUAL_COMPUTED_SCHEMA_VERSION = 4`, file fondamentaux, portefeuilles, runs backtest, jeu Finance, miroirs locaux de watchlists/screeners/stratégies PG).
3. **Coffre Deuxième Cerveau (`BRAIN_DATA_DIR`)** : source de vérité en fichiers Markdown + frontmatter YAML dans `<brain_data_dir>/<safe_user_id>/`, versionnés par dépôt Git local + index SQLite WAL reconstructible (`brain_index.db`, FTS5 + chunks + embeddings).
4. **Stockage disque applicatif (`APP_DATA_DIR`)** : pièces jointes (`uploads/`), coffre du Studio Cours Flashback (`courses_vault/<safe_user_id>/{raw,derived}/`, `ADR-0018`), images/sons générés, assets WebP des documents visuels, cache TTS LRU (max 512 MiB).

## 3. Proxy Frontend & Streaming SSE (`ADR-0002`)

- `frontend/next.config.ts` configure `proxyClientMaxBodySize: "160mb"`, `proxyTimeout: 660_000` et redirige `/api/:path*` et `/p/:path*` vers `BACKEND_URL` (`http://clair-api:8001`).
- Les routes critiques SSE passent par **5 Route Handlers dédiés** (`frontend/app/api/`) pour empêcher le buffering (`X-Accel-Buffering: no`), filtrer les en-têtes hop-by-hop (`host`, `connection`, `content-length`, `x-forwarded-for`, `x-real-ip`) et valider l'identifiant (`^[A-Za-z0-9_-]{1,64}$`) :
  - `POST /api/conversations/[id]/messages` (JSON ≤ 10 Mo, propage `Set-Cookie`)
  - `POST /api/conversations/[id]/jarvis` (binaire ≤ 16 Mo multipart côté proxy / 15 Mo audio backend, propage `Set-Cookie`)
  - `GET /api/arena/debates/[id]/events` (SSE GET ré-attachable, `X-Content-Type-Options: nosniff` + propagation `Set-Cookie`)
  - `POST /api/flashback/chats/[sessionId]/messages` (SSE tuteurs IA du Studio Cours, JSON ≤ 512 Ko, `X-Accel-Buffering: no` + propagation `Set-Cookie`)
  - `POST /api/books/[sheetId]/tutors/[persona]/messages` (SSE 4 tuteurs IA des Fiches de Lecture, JSON ≤ 512 Ko, whitelist persona, `X-Accel-Buffering: no` + propagation `Set-Cookie`)
- Les studios autonomes s'ouvrent dans des onglets dédiés via `/studio/[tool]` (`ADR-0011`).

## 4. Routage LLM Hybride (`ADR-0003`)

Centralisé dans `backend/app/providers.py` et `backend/app/google_cloud.py` :
- **Mode Démo (`DEMO_MODE=true`)** : réponses locales déterministes, aucun appel payant externe.
- **Google Cloud (modèles `google/*`)** : `should_route_to_google_cloud()` sélectionne selon `GOOGLE_CLOUD_MODE` l'ordre `vertex_oauth` (auto-découverte du fichier ADC `/run/secrets/gcp-adc.json` et de son `project_id`/`quota_project_id`) > `vertex_api_key` > `gemini_api`. En `vertex_oauth`, un HTTP `404` régional sur `post_chat_completion` ou `open_chat_stream` retente automatiquement `locations/global` (et variante `-preview` pour `gemini-3*`/`gemini-4*`/`gemini-helium*`) sur Vertex AI avant tout échec ou repli ; l'ancien identifiant `gemini-4-hydrogen` est normalisé de façon transparente vers `gemini-helium` (sauf surcharge `GOOGLE_CLOUD_MODEL_MAP`). **Politique de coût & Mode Premium `IA+` (`ai_tier.py`)** : 100 % des défauts et replis automatiques (backend, Studio Cours Flashback, DeepSearch, Finance, Présentations, Écriture, Multi-Agents, Arène) utilisent `google/gemini-helium` (et `google/gemini-3.5-flash-lite` pour les micro-tâches), sans jamais escalader silencieusement vers `neon`/`argon`/`carbon`. Un bouton **`IA+`** (`<AiPremiumToggle />`, scopé par studio et réinitialisé à chaque session d'onglet) permet de basculer en 1 clic sur `google/gemini-4-neon` ou tout autre modèle Google autorisé via les en-têtes `X-Clair-Ai-Tier` / `X-Clair-Ai-Model` (middleware `request_ai_tier_scope`, promotion ciblée sur `gemini-helium` uniquement). Le prompt caching OpenRouter est désactivé sur cette route.
- **OpenRouter (autres modèles ou repli opt-in `GOOGLE_CLOUD_FALLBACK_OPENROUTER=true`)** : via `LLM_API_KEY`, avec prompt caching optionnel (`prepare_messages_for_caching`). Tous les modèles par défaut LLM/DeepSearch/Hermes/Multi-Agents ciblent Vertex AI (`google/*`) ; `DEFAULT_IMAGE_MODEL` reste `ideogram-4-5` et `visual_documents.py` conserve Mistral OCR, tandis que `vertex_ocr.py` (`google/gemini-3.8-flash`) assure l'OCR prioritaire hors Documents Illustrés dès que Google Cloud est actif.
- **Normalisation du flux** : `ThinkTagSplitter` sépare les balises `<think>` en événements SSE `thought` vs `delta`. Les coupures fournisseur (`RECITATION`, `content_filter`, `length`) sont journalisées en `WARNING` et signalées par `_truncation_notice` en fin de flux.

## 5. Sécurité, Authentification & Isolation

- **Sessions** : jeton aléatoire 32 o (`secrets.token_urlsafe(32)`), stocké haché SHA-256 (`auth_sessions.token_hash`), cookie `HttpOnly`, `SameSite=Lax`, `Path=/`. Mots de passe hachés via `scrypt` (`n=2^14, r=8, p=1, dklen=32`, sel 16 o) comparés en temps constant (`hmac.compare_digest`).
- **Cloisonnement multi-utilisateurs** : toutes les tables privées portent `user_id` (FK `users.id ON DELETE CASCADE` en PG, ou filtrage `user_id = ?` en SQLite / `<safe_user_id>/` sur disque). Les accès croisés retournent `404`.
- **Contrôle d'origine CSRF (`main.py`)** : toute requête mutante (`POST/PUT/PATCH/DELETE`) exige `Origin in settings.origins` (sinon `403`), **sauf** `/api/hermes/mcp*` authentifié par Bearer `HERMES_API_KEY`.
- **Coffre-fort clés API (`ADR-0007`)** : 8 clés autorisées chiffrées AES-256-GCM (`v1:<nonce96>:<ct+tag>`, AAD lié au nom de clé) en base (`api_key_overrides`), jamais retournées en clair (write-only), protégées par rôle admin + vérification Sudo.
- **Isolation des contenus HTML/SVG générés (`ADR-0006`)** : rendu inline sous CSP `sandbox` stricte (`INLINE_HTML_SANDBOX_CSP` + `inject_sandbox_storage_shim` pour tolérer `localStorage` bloqué), `X-Content-Type-Options: nosniff`, et en-têtes Next.js (`X-Frame-Options: SAMEORIGIN`, `CSP frame-ancestors 'self'; object-src 'none'`).

## 6. Cycle de Vie, Concurrence & Invariants

- **Démarrage (`lifespan` dans `main.py`)** : `bootstrap_database()` (DDL idempotent + contrôle d'au moins 1 admin actif), chargement `ApiKeyVault`, configuration `finance_warehouse.db`, lancement des tâches de fond `brain_jobs`, `flashback_worker` (`fb_background_jobs`, remise en file sûre des jobs interrompus au boot) et (hors démo) boucle quotidienne Finance (synchro + sauvegarde JSON 04h00 active même hors-ligne). En mode local SQLite, active `foreign_keys=ON`, `journal_mode=WAL`, `synchronous=FULL` et `mmap_size=0`.
- **Arrêt propre (`POST /api/system/prepare-shutdown` & `scripts/backup.sh`)** : active `app.state.shutting_down = True`, ce qui gèle toute écriture HTTP en `503` (hors `prepare-shutdown`, `resume`, `logout`), arrête coopérativement les workers `brain_jobs`, `flashback_worker`, `arena_jobs`, `visual_doc_jobs` et la synchro Finance, attend la fin des streams de tchat (`app.state.locks`), déclenche `backup_finance_user_tables_json` (y compris dans `lifespan` shutdown) puis effectue un checkpoint WAL (`PRAGMA mmap_size=0`) sur `finance_warehouse.db` et `brain_index.db`. `POST /api/system/resume` lève le gel et relance `brain_jobs`, `flashback_worker` et `sync_task`. `scripts/backup.sh` (`pg_dump --format=custom` rotatif + backup JSON Finance + option `--with-warehouse`) est exécuté avant `scripts/update.sh` et `scripts/start.sh stop`.
- **Mode Hors-Ligne Utilisateur Global (`offline_mode.py`, `GET/POST /api/system/offline-mode`)** : interrupteur explicite 100 % contrôlé par l'utilisateur (zéro sonde réseau automatique, zéro `navigator.onLine`), persisté atomiquement dans `APP_DATA_DIR/offline_mode.json` (`app.state.offline_mode: bool`, exposé dans `GET /api/config` sous `offline_mode`) et synchronisé entre onglets (`BroadcastChannel("clair_cross_tab_v1")` + `localStorage` + en-tête `X-Clair-Offline: 1`). Lorsqu'il est actif (`offline = true`), un disjoncteur central verrouille tous les adaptateurs externes (`providers.py`, `google_cloud.py`, `google_audio_vertex.py`, `vertex_ocr.py`, `web.py`, `youtube.py`, `voice.py`, `providers_audio.py`, `providers_images.py`) en levant immédiatement `HTTP 503` (`code = "OFFLINE_MODE"`, `0 ms`), met en veille coopérative les workers/jobs réseau (`pause_all_fb_jobs_sync`, `visual_doc_jobs.pause_all`, `stop_active_ticker_syncs`, `stop_active_sync_task`, `arena_jobs`, report des `url_capture` Brain et de la synchro Finance 04h00 ; relance des jobs Cours via `resume_paused_fb_jobs_sync` au retour en ligne), tandis que toutes les lectures/écritures locales sans IA fonctionnent en `< 100 ms` sur PostgreSQL + SQLite + coffres disque, sans aucun `@import` CSS Google Fonts bloquant (`design-tokens.css`, `visual-doc-book-reader.module.css`).
- **Concurrence** : verrous `asyncio.Lock` par `"{user_id}:{conversation_id}"` dans `app.state.locks` (retourne `409` en cas de double requête simultanée ; purge au-delà de 512 verrous inactifs).
- **Mono-processus** : l'architecture actuelle repose sur un seul processus Uvicorn (singletons RAM : `locks`, `login_failures`, `sudo_failures`, `arena_jobs`, `hermes_leases`, `_WAKE_EVENT` Brain, état sync Finance).
