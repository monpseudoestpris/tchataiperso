# Mode Hors-Ligne Utilisateur Global (« Local-DB-First ») — Finance, Cours, Brain & Tous Studios clAIr

- **Créé le** : `2026-12-17`
- **Statut** : `TERMINÉ`

---

## 1. Demande & Objectif Vérifiable

Permettre à l'utilisateur de basculer **toute l'application clAIr** en **Mode Hors-Ligne** via un interrupteur explicite global (synchronisé sur tous les onglets `/` et `/studio/[tool]` et persisté côté serveur), afin que :

1. **Toutes les fonctionnalités SANS IA fonctionnent intégralement et instantanément (`< 100 ms`) sur les bases locales** (PostgreSQL + `finance_warehouse.db` + `brain_index.db` / Vault Git + `courses_vault` + `uploads/`), sans aucun appel réseau sortant, sans timeout de 10–120 s, sans chargement CDN bloquant et sans écrasement destructif de cache expiré :
   - **Finance en entier** : Screener (~30 276 titres, presets, `Filtres persos`, réindexation locale), Backtest Point-in-Time (`run`, `sweep`, `inspect`, stratégies & runs sauvegardés, repli benchmark `0 ms`), Portefeuilles (CRUD, `snapshot`, FX local, Générateur 14 critères, Conseiller déterministe `overview/simulate/apply`, Optimiseur Quant 6 méthodes), Watchlists (dernier cours EOD servi même si `eod_synced_date < today`, ajout local depuis les ~30 276 symboles), Graphique & Détails (repli gracieux de `1d`/`5d` sur EOD, sélection auto d'un ticker présent en base si `"Air Liquide"` est absent), Dossier, 31 Scores, 13 Valorisations, États Financiers & Synthèse Uncle Stock, Dividendes, Indices, Matières premières, Secteurs, Thématiques (REITs, Holdings, 13F), Calendrier Résultats, Insiders, EUFUND, Jeu Finance (`Replay`), et **lecture/export de 100 % des archives IA, rapports PDF et Fiches Slides déjà en base**.
   - **Studio Cours (`Flashback`)** : lecture des cours Triple Vue (`Cahier fun`, édition Markdown + preview HTML déterministe, PDF/images/audios originaux), **révision complète des Flashcards FSRS v5 + création/édition manuelle de cartes recto/verso**, **rejeu illimité des Quiz déjà générés** (*nouveau bouton « Rejouer ce quiz » + option mélange*), carnet d'erreurs (*« Rejouer mes erreurs »* + conversion FSRS), drill **Méthodo & Automatismes (*Flash Réflexe*)**, **rejeu d'Exercices existants** (indices `1→2→3` + correction déterministe AST `mcq`/`numeric` et fallback lexical local), consultation des Fiches Mémo, Mindmaps, parcours **Oscours**, Podcasts `.wav`, Slides (+ exports `.pptx`/`.pdf` et Coach Oral texte déterministe), discussions passées des 4 Personas, et Backup ZIP.
   - **Studio Langues & Studio Code** : révision cartes SM-2, rejeu à volonté des quiz/quiz avancés des leçons existantes (avec audio servi depuis `tts_cache.py` et skip sans pénalité des items vocaux non cachés), édition CodeMirror + sauvegarde de brouillon + indices/solution sur les exercices Code existants.
   - **Deuxième Cerveau (`Brain`)** : recherche `Ctrl+K` instantanée en `< 15 ms` sur FTS5 + TF-IDF RRF (court-circuit `0 ms` des appels Vertex `text-embedding-004`), CRUD notes `.md`, tâches, Graphe, Table, Kanban, Canvas, blocs `query`/`calc`, historique Git, SRS SM-2, import/export ZIP/Markdown/PDF-texte local (`pypdf`).
   - **Tchat, Rapports & 8 Studios Créatifs/Médias** : navigation dans les conversations, Topics, Souvenirs, Compétences, Code Canvas, exports HTML/Slides déterministes, révision interactive (Flashcards/QCM/Cloze 100 % client) des rapports `Mode Apprendre` & `DeepSearch` sauvegardés, lecture des débats `Arène`, Liseuse 3D & Q&R de `Documents Illustrés`, édition code/aperçu de `monClair Pages`, mini-apps HTML locales & historique de `Composants`, visionneuse/édition manuelle/exports PDF & HTML de `Présentations`, Galerie `Images`, Audiothèque `Sons`, transcriptions de `Mes Vidéos`, lecteur & Design Studio local de `Blogs`.
2. **Toutes les fonctionnalités AVEC IA ou Synchronisation Internet externe soient proprement grisées/désactivées** (`disabled` + infobulle claire côté UI, et refus immédiat `HTTP 503` `code = "OFFLINE_MODE"` côté backend, avec mise en pause coopérative des workers de fond).

---

## 2. Décisions Validées (One-Way Doors)

1. **Déclenchement & Portée (`A1` validé par l'utilisateur — Zéro détection réseau automatique)** :
   - **Mode Hors-Ligne global à toute l'application**, activé et désactivé **exclusivement** par l'utilisateur via un interrupteur explicite accessible en 1 clic dans la barre supérieure (`ChatApp`, `StudioStandaloneShell` `/studio/[tool]`, `FinanceModal`, `SpatialCommandPalette`).
   - **Aucune sonde réseau ni écoute `navigator.onLine`** : l'état repose uniquement sur le choix explicite de l'utilisateur, synchronisé en temps réel entre tous les onglets (`BroadcastChannel("clair_cross_tab_v1")` + `localStorage`) et persisté côté serveur (`app_data_dir/offline_mode.json` + `app.state.offline_mode`, exposé dans `GET /api/config` et piloté via `GET/POST /api/system/offline-mode` + en-tête client `X-Clair-Offline: 1`).
2. **Bouton « Compléter » du Screener Finance (`A2` validé par l'utilisateur)** :
   - **Complètement grisé et désactivé** tant que le Mode Hors-Ligne est actif (et `POST /api/finance/fundamentals-queue/boost` retourne `HTTP 503 OFFLINE_MODE`).
3. **Isolation des tests automatisés (`pytest`)** :
   - `offline_mode` vaut `False` par défaut au démarrage d'une instance de test fraîche (`tmp_path`), préservant 100 % des suites `pytest` existantes sans toucher à leurs mocks.

---

## 3. Deltas de Spécification (`specs/00`, `01`, `04`, `05`, `06`, `07` + `02`, `03`, `08`)

### `specs/00-architecture.md` & `specs/01-auth-users-system.md`

#### ADDED
- **[Mode Hors-Ligne Utilisateur Global (`offline_mode.py`, `GET/POST /api/system/offline-mode`)]** :
  - État global de l'instance personnelle persisté atomiquement dans `APP_DATA_DIR/offline_mode.json` et reflété en mémoire dans `app.state.offline_mode: bool` (exposé dans `GET /api/config` sous `offline_mode`).
  - `GET /api/system/offline-mode` et `POST /api/system/offline-mode` (`{ "offline": bool }`, protégés par `Depends(current_user)`) permettent d'activer ou désactiver le Mode Hors-Ligne.
  - À l'activation (`offline = true`) :
    1. Tous les adaptateurs externes (`providers.py`, `google_cloud.py`, `google_audio_vertex.py`, `openrouter.py`, `vertex_ocr.py`, `web.py`, `youtube.py`) sont verrouillés par un coupe-circuit central levant immédiatement `HTTP 503` (`{ "code": "OFFLINE_MODE", "message": "..." }`) en `0 ms` (hors `DEMO_MODE=true` pour les mocks de tests explicites si non hors-ligne).
    2. `GET /api/config` n'interroge plus OpenRouter à l'expiration du TTL 15 min et sert immédiatement les catalogues de modèles locaux/statiques.
    3. Les workers et jobs réseau en arrière-plan sont mis en pause coopérativement sans perte ni échec (`pause_all_fb_jobs_sync`, `visual_doc_jobs.pause_all`, `stop_active_ticker_syncs`, `stop_active_sync_task`, `arena_jobs`, report des `url_capture` Brain et de la synchro Finance 04h00) ; à la désactivation (`offline = false`), `resume_paused_fb_jobs_sync` relance les jobs Cours mis en pause.
  - Côté navigateur, les feuilles CSS globales (`design-tokens.css`, `visual-doc-book-reader.module.css`) ne contiennent aucun `@import url("https://fonts.googleapis.com/...")` bloquant le rendu hors-ligne.

### `specs/04-finance-data-screener-dossier.md` & `specs/05-finance-portfolio-backtest-game.md`

#### ADDED
- **[Verrouillage Hors-Ligne Finance (`HTTP 503 OFFLINE_MODE`)]** :
  - En Mode Hors-Ligne, les **10 routes IA Finance** (`POST /dossier/analyze`, `POST /dossier/expert`, `POST /news/search`, `POST /reports`, `POST /moat/analyze`, `POST /portfolios/import-screenshot/analyze`, `POST /portfolios/advisor/ask`, `POST /portfolios/strategist/chat`, `POST /slides/generate-stream`, `POST /slides/{deck_id}/slides/{slide_number}/regenerate`) et les **16 routes de synchro externe** (incluant `POST /fundamentals-queue/boost`, `POST /fundamentals-queue/run`, `POST /portfolios/sync-prices`, `POST /sync-preferences/{run,upgrade-eodhd,run-source,ensure-counts}`, `POST /catalog/exchanges/sync`, `POST /indices/{code}/performances`, `POST /thematic/managers/sync-13f`, `POST /screener/{hydrate,hydrate-bars,etf-exchanges/load}`, `POST /earnings-calendar/sync`, `POST /insiders/sync`) retournent `HTTP 503` (`OFFLINE_MODE`) et leurs boutons UI (dont « Compléter » dans le Screener) sont grisés.
  - Les routes locales `POST /screener/rebuild`, `POST /dividends/hydrate-universe`, `POST /portfolios/{id}/holdings/bulk`, `POST /reports/{id}/visual-doc`, `GET /slides/{id}/pdf`, `advisor/{overview,simulate,apply}` et `builder/{catalog,preview-count,generate,apply}` demeurent 100 % actives.

#### MODIFIED
- **[Résilience `Local-DB-First` & Zéro-Écrasement des Lectures Finance]** :
  - En Mode Hors-Ligne (et en repli de toute erreur réseau même en ligne) :
    1. `_sync_dossier_news` et `get_index_composition` n'écrasent **jamais** un cache SQLite existant par `[]` ou `_FALLBACK_CONSTITUENTS`.
    2. `GET /watchlist` retombe toujours sur `get_stored_eod_bars` même si `eod_synced_date < today` ou `< 260` barres ; `POST /watchlist` résout localement les instruments présents dans `finance_instruments`, `finance_screener_snapshots` et `finance_exchange_symbols`.
    3. `GET /details` sert les barres SQLite existantes sans exiger `is_eod_fresh_today`, replie gracieusement `1d`/`5d` sur les dernières séances EOD (`intraday_unavailable_offline = true`), et `FinanceModal` sélectionne un symbole local présent en base si `"Air Liquide"` est absent.
    4. `GET /dossier`, `/statements`, `/dividends`, `/news`, `/indices*`, `/commodities`, `/markets/overview`, `/catalog/exchanges`, `/funds/{eufund,search}`, `/eodhd-usage` et `/fundamentals-queue` court-circuitent tout appel HTTP en `0 ms` hors-ligne, rabattent `refresh=true` sur le cache SQLite (`max_age_seconds=None`), et `FinanceDossierPanel` / `FinanceStatements` n'écrasent jamais les données déjà affichées si un rafraîchissement échoue.
    5. `POST /backtest/{run,sweep}` court-circuite le téléchargement de benchmark (`< 40` barres) en `0 ms` vers le benchmark équipondéré local ; la boucle 04h00 n'avance pas `last_run_at` si exécutée en Mode Hors-Ligne.

### `specs/06-brain-second-brain.md` & `specs/07-learning-studios.md` (+ `specs/02`, `03`, `08`)

#### ADDED
- **[Studio Cours — Rejeu Hors-Ligne des Quiz & Exercices + Flashcards Manuelles]** :
  - Dans `WorkshopsPanel` / `QuizStepViewer`, tout set de Quiz existant (`fb_practice_sessions`) expose une action **« Rejouer ce quiz »** (avec mélange optionnel des questions/choix) permettant de recommencer la tentative localement et de la soumettre à `POST /api/flashback/workshops/quiz/{session_id}/submit` (correction déterministe sans IA).
  - Endpoints locaux `POST /api/flashback/workshops/themes/{theme_id}/flashcards/custom` et `PATCH /api/flashback/workshops/flashcards/{flashcard_id}` (isolés par `user_id`, bornes de taille validées) permettant de créer et modifier manuellement des cartes FSRS recto/verso hors-ligne.
  - Dans `StemExerciseLab`, action **« Recommencer l'exercice »** sur toute session existante ; en Mode Hors-Ligne, `POST /api/flashback/themes/{id}/warm-cache` est un no-op immédiat (`0 ms`) et la soumission d'une question ouverte bascule sur l'évaluateur lexical déterministe local avec mention explicite.

#### MODIFIED
- **[Deuxième Cerveau, Studio Langues & Exports Tchat en Mode Hors-Ligne]** :
  - En Mode Hors-Ligne, `GET /api/brain/search` court-circuite `maybe_cache_gemini_embeddings` et `embed_single_query_gemini` en `0 ms` et exécute la recherche hybride locale SQLite FTS5 + TF-IDF RRF (`< 15 ms`) ; `brain_jobs` bascule immédiatement sur `_heuristic_triage` local et conserve les `url_capture` en `pending` sans incrémenter `attempts` ; `brain_io` extrait les PDF texte via `pypdf` local sans appeler Vertex/Mistral OCR.
  - Dans Studio Langues, `POST /api/language/tts` sert immédiatement les fichiers présents dans `tts_cache.py` et retourne `HTTP 503` (`OFFLINE_MODE`) sans appel réseau en cas de cache-miss ; `QuizRunner` adapte/permet de passer sans pénalité les exercices oraux/écoute non cachés et coupe `maybeAutoIllustrate`.
  - En Mode Hors-Ligne, `GET /api/conversations/{id}/html` (sans snapshot `ChatSite` existant) et `GET .../slides` basculent directement sur les générateurs déterministes locaux (`generate_chat_export_html` et `fallback_ai_slides`).

---

## 4. Découpage & Suivi des Tranches (`plan-and-slice` : `<= 6` fichiers prod & `< 500` lignes / sous-tranche)

- [x] **`T1a` — Socle Backend Mode Hors-Ligne Global, `/api/system/offline-mode`, `GET /api/config` & Veille Workers**
  `[One-Way] · [Runtime] · [~250 lines / 5 files] · [Seams checked: Yes]`
  - Créer `backend/app/offline_mode.py` ; modifier `backend/app/routers/system.py`, `backend/app/main.py`, `backend/app/config.py`, `backend/app/providers.py`.
  - Tests : `backend/tests/test_offline_mode_system.py`.

- [x] **`T1b` — Coupe-Circuit Bas Niveau des Adaptateurs Externes (Vertex, Audio, OCR, Web, YouTube)**
  `[Two-Way] · [Runtime] · [~110 lines / 5 files] · [Seams checked: Yes]`
  - Modifier `backend/app/google_cloud.py`, `backend/app/google_audio_vertex.py`, `backend/app/vertex_ocr.py`, `backend/app/web.py`, `backend/app/youtube.py`.
  - Tests : extension de `backend/tests/test_offline_mode_system.py`.

- [x] **`T2a` — Finance Backend Hors-Ligne (1/3) : Watchlists, Détails/Graphique, Dossier, États, Dividendes & News**
  `[Two-Way] · [Runtime] · [~240 lines / 6 files] · [Seams checked: Yes]`
  - Modifier `backend/app/finance_watchlist.py`, `backend/app/finance.py`, `backend/app/finance_dossier.py`, `backend/app/finance_provider.py`, `backend/app/finance_dividends.py`, `backend/app/finance_news.py`.
  - Tests : `backend/tests/test_finance_offline_reads.py`.

- [x] **`T2b` — Finance Backend Hors-Ligne (2/3) : Indices, Matières Premières, Marchés, Catalogues/EUFUND & Synchro 04h00**
  `[Two-Way] · [Runtime] · [~210 lines / 5 files] · [Seams checked: Yes]`
  - Modifier `backend/app/finance_indices.py`, `backend/app/finance_commodities.py`, `backend/app/finance_markets_overview.py`, `backend/app/finance_funds.py`, `backend/app/finance_eodhd_exchanges.py`.
  - Tests : `backend/tests/test_finance_offline_reads.py`.

- [x] **`T2c` — Finance Backend Hors-Ligne (3/3) : Backtest Benchmark, Queue/Quota, `ticker_sync` & Gardes `503` Routers**
  `[Two-Way] · [Runtime] · [~230 lines / 6 files] · [Seams checked: Yes]`
  - Modifier `backend/app/routers/finance_backtest.py`, `backend/app/finance_fundamentals_scheduler.py`, `backend/app/finance_ticker_sync.py`, `backend/app/routers/finance.py`, `backend/app/routers/finance_portfolio.py`, `backend/app/routers/finance_slides.py` (incluant `503` sur `fundamentals-queue/boost`).
  - Tests : `backend/tests/test_finance_offline_guards_api.py`.

- [x] **`T3a` — Backend Hors-Ligne : Studio Cours (Flashcards manuelles, `warm-cache` 0 ms, Exos), Langues TTS Cache & Exports Tchat**
  `[Two-Way] · [Runtime] · [~220 lines / 6 files] · [Seams checked: Yes]`
  - Modifier `backend/app/flashback/workshops_engine.py`, `backend/app/flashback/routers/workshops_router.py`, `backend/app/flashback/routers/knowledge_router.py`, `backend/app/flashback/stem_exercises_engine.py`, `backend/app/routers/language.py`, `backend/app/presentation_html.py` (+ `chat_site_store.py` si ≤ 6 fichiers -> mettons `chat_site_store.py` en `T3b` !).
  - Tests : `backend/tests/test_offline_studios_and_brain.py`.

- [x] **`T3b` — Backend Hors-Ligne : Deuxième Cerveau (`Brain` Search 0 ms, Jobs `url_capture`, PDF local) & `ChatSite` Fallback**
  `[Two-Way] · [Runtime] · [~140 lines / 5 files] · [Seams checked: Yes]`
  - Modifier `backend/app/brain_chunks.py`, `backend/app/brain_triage.py`, `backend/app/brain_jobs.py`, `backend/app/brain_io.py`, `backend/app/chat_site_store.py`.
  - Tests : `backend/tests/test_offline_studios_and_brain.py`.

- [x] **`T4a` — Socle Frontend `useOfflineMode`, Interrupteur `OfflineModeToggle`, Pont Inter-Onglets & Polices Non-Bloquantes**
  `[Two-Way] · [Runtime] · [~280 lines / 6 files] · [Seams checked: Yes]`
  - Créer `frontend/lib/offline-mode-store.ts`, `frontend/lib/offline-mode.ts`, `frontend/components/offline-mode-toggle.tsx` et `frontend/components/offline-mode-toggle.module.css`.
  - Modifier `frontend/lib/cross-tab-bridge.ts`, `frontend/lib/api-client.ts`, `frontend/lib/api.ts` (en-tête `X-Clair-Offline: 1`) et `frontend/app/design-tokens.css` (retrait du `@import` Google Fonts bloquant au profit d'un chargement non-bloquant coupé hors-ligne).
  - Tests : `frontend/tests/offline-mode-global.test.mjs`.

- [x] **`T4b` — Intégration Shell Global : `ChatApp`, `StudioStandaloneShell`, `SpatialCommandPalette` & `ToolsModal`**
  `[Two-Way] · [Runtime] · [~220 lines / 5 files] · [Seams checked: Yes]`
  - Modifier `frontend/app/layout.tsx` (chargement non-bloquant polices), `frontend/components/chat-app.tsx` (interrupteur topbar + désactivation envoi IA/micro/Jarvis/classify tout en gardant lecture, Code Canvas, Souvenirs, Skills & rapports `Learn` actifs), `frontend/components/studio-standalone-shell.tsx`, `frontend/components/spatial-command-palette.tsx`, `frontend/components/tools-modal.tsx`.

- [x] **`T5a` — Frontend Finance Hors-Ligne (1/4) : `FinanceModal`, Dossier, États, Experts, MOAT & News**
  `[Two-Way] · [Runtime] · [~230 lines / 6 files] · [Seams checked: Yes]`
  - Modifier `frontend/components/finance-modal.tsx` (interrupteur hors-ligne en-tête, fallback ticker local si `"Air Liquide"` absent, coupure `background_sync`/intraday/auto-load indice), `finance-dossier-panel.tsx` (logo externe coupé, protection anti-écrasement `handleRefresh`, IA grisée), `finance-statements.tsx`, `finance-experts-panel.tsx`, `finance-moat-panel.tsx`, `finance-news-panel.tsx`.

- [x] **`T5b` — Frontend Finance Hors-Ligne (2/4) : Slides, Rapports, RichReport, Portefeuille, Architecte & Backtest**
  `[Two-Way] · [Runtime] · [~220 lines / 6 files] · [Seams checked: Yes]`
  - Modifier `frontend/components/finance-slides-panel.tsx`, `finance-reports-panel.tsx`, `finance-rich-report.tsx`, `finance-portfolio-panel.tsx`, `finance-portfolio-architect.tsx` (guidage `wizard` → `studio`/`quant` locaux), `finance-backtest-results.tsx`.

- [x] **`T5c` — Frontend Finance Hors-Ligne (3/4) : Screener (« Compléter » grisé), Synchro, Indices, EUFUND, Matières & Résultats**
  `[Two-Way] · [Runtime] · [~180 lines / 6 files] · [Seams checked: Yes]`
  - Modifier `frontend/components/finance-screener-panel.tsx` (bouton **« Compléter » complètement grisé** hors-ligne + pause polling caché), `finance-sync-panel.tsx` (« Réindexer le Screener » maintenu actif, synchros HTTP grisées), `finance-indices-panel.tsx`, `finance-eufund-browser.tsx`, `finance-commodities-strip.tsx`, `finance-earnings-calendar.tsx`.

- [x] **`T5d` — Frontend Finance Hors-Ligne (4/4) : Insiders, Rapports Thématiques 13F, Debug & Tests Node Finance**
  `[Two-Way] · [Runtime] · [~110 lines / 3 files] · [Seams checked: Yes]`
  - Modifier `frontend/components/finance-insiders-panel.tsx`, `finance-thematic-reports-panel.tsx`, `finance-debug-panel.tsx` + `frontend/tests/finance-offline-mode.test.mjs`.

- [x] **`T6a` — Frontend Studio Cours Hors-Ligne (1/2) : « Rejouer ce Quiz », Flashcards Manuelles, Exercices & Coquille `StudioShell`**
  `[Two-Way] · [Runtime] · [~290 lines / 6 files] · [Seams checked: Yes]`
  - Modifier `frontend/components/flashback/StudioShell.tsx` (arrêt `warm-cache` hors-ligne), `frontend/lib/flashback/workshopReplay.ts`, `frontend/components/flashback/WorkshopOfflineControls.tsx`, `frontend/components/flashback/WorkshopsPanel.tsx` (**bouton « Rejouer ce quiz » + mélange optionnel**, modale/formulaire création & édition manuelle Flashcard FSRS, grisage générations IA), `QuizStepViewer.tsx`, `FlashcardDeck3D.tsx`, `StemExerciseLab.tsx` (**bouton « Recommencer l'exercice »** + grisage génération/variante IA).
  - Tests : `frontend/tests/flashback-offline-replay.test.mjs`.

- [x] **`T6b` — Frontend Studio Cours Hors-Ligne (2/2) : Cours Triple Vue, Méthodo, Oscours, Restitution, Commentaire & Personas**
  `[Two-Way] · [Runtime] · [~170 lines / 6 files] · [Seams checked: Yes]`
  - Modifier `frontend/components/flashback/PrestigeCourseHtmlView.tsx`, `MethodoAutomatismesPanel.tsx`, `OscoursPanel.tsx`, `StudioAndMasteryPanel.tsx`, `CommentaryLab.tsx`, `ChatPersonasPanel.tsx`, `ActiveRecallLabs.tsx`, `RecitationLab.tsx` (préservation intégrale des lectures/drills/exports locaux, grisage des actions IA).

- [x] **`T6c` — Frontend Hors-Ligne : Studio Langues, Studio Code & Deuxième Cerveau (`Brain` + KaTeX HTML sans CDN)**
  `[Two-Way] · [Runtime] · [~210 lines / 6 files] · [Seams checked: Yes]`
  - Modifier `frontend/components/language-lessons-panel.tsx`, `frontend/components/language-quiz.tsx` (coupure `maybeAutoIllustrate`, tolérance hors-ligne sur `speak`/`listen` non cachés), `frontend/components/code-exercise-workspace.tsx`, `frontend/components/brain-studio.tsx`, `frontend/components/brain-command-palette.tsx`, `frontend/lib/brain-html-katex.ts` (suppression du `<link>` CDN jsDelivr KaTeX bloquant hors-ligne).

- [x] **`T7a` — Frontend Hors-Ligne Studios Créatifs (1/2) : Documents Illustrés, Pages, Composants, Présentations & Images**
  `[Two-Way] · [Runtime] · [~190 lines / 6 files] · [Seams checked: Yes]`
  - Modifier `frontend/components/visual-doc-book-reader.module.css` (retrait `@import` Google Fonts bloquant), `visual-doc-modal.tsx`, `web-page-modal.tsx`, `dynamic-components-modal.tsx`, `presentation-studio-modal.tsx`, `image-studio-modal.tsx`.

- [x] **`T7b` — Frontend Hors-Ligne Studios Créatifs (2/2) : Sons, Vidéos, Blogs, Arène, DeepSearch & Hermes**
  `[Two-Way] · [Runtime] · [~180 lines / 6 files] · [Seams checked: Yes]`
  - Modifier `frontend/components/sound-studio-modal.tsx`, `video-library-modal.tsx`, `blog-modal.tsx`, `arena-studio-modal.tsx`, `deep-search-modal.tsx`, `hermes-agent-modal.tsx`.

- [x] **`T8` — Vérification Adversariale Globale, Non-Régression & Fusion Zéro-Drift dans `specs/` + `HANDOFF.md`**
  `[Two-Way] · [Static] · [~160 lines / 6 files] · [Seams checked: Yes]`
  - Exécuter les suites backend (`pytest`) et frontend (`npm run typecheck`, `npm run lint`, `npm test`), fusionner les deltas validés dans `specs/00-architecture.md`, `specs/01-auth-users-system.md`, `specs/04-finance-data-screener-dossier.md`, `specs/05-finance-portfolio-backtest-game.md`, `specs/06-brain-second-brain.md`, `specs/07-learning-studios.md`, et mettre à jour `HANDOFF.md`.

---

## 5. Journal de Preuves

- **Backend (`T1a`–`T3b`)** :
  - `cd backend && .venv/bin/python -m pytest tests/test_offline_mode_system.py tests/test_finance_offline_reads.py tests/test_finance_offline_guards_api.py tests/test_offline_studios_and_brain.py tests/test_finance_portfolio.py tests/test_finance_screener.py tests/test_finance_backtest_api.py tests/test_flashback_foundation.py tests/test_flashback_stem_exercises.py` → **`37 passed`**
  - `cd backend && .venv/bin/python -m pytest tests/test_google_cloud.py tests/test_providers.py` → **`160 passed`**
- **Frontend (`T4a`–`T8`)** :
  - `cd frontend && npm run typecheck` (`tsc --noEmit`) → **`0` erreur**
  - `cd frontend && npm run lint` (`eslint . --max-warnings 0`) → **`0` erreur, `0` warning**
  - `cd frontend && npm test` (`node --test tests/*.cjs tests/*.mjs`) → **`273/273 pass` (`0` fail)** (incluant `offline-mode-global.test.mjs` `3/3`, `finance-offline-mode.test.mjs` `4/4`, `flashback-offline-replay.test.mjs` `2/2`, `finance-*.test.mjs` `79/79`).
- **Spécifications fusionnées (`Zero-Drift`)** : `specs/00-architecture.md`, `specs/01-auth-users-system.md`, `specs/04-finance-data-screener-dossier.md`, `specs/05-finance-portfolio-backtest-game.md`, `specs/06-brain-second-brain.md`, `specs/07-learning-studios.md`.

---

## 6. Prochaine Tranche

Aucune — plan entièrement livré et vérifié (`T1a` → `T8`).
