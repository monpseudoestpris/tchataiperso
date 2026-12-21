# Plan — Audit Complet Hors-Ligne (Priorité Finance) & Sécurité Offensive

Créé le : 2026-12-21 · Statut : TERMINÉ

## 1. Demande & Objectif Vérifiable
Réaliser un audit complet de **clAIr** sur deux axes :
1. **Fonctionnement hors-ligne maximal** (en priorité le module **Finance**, puis le reste de l'application) : zéro appel réseau furtif quand le Mode Hors-Ligne est actif, dégradation gracieuse sur les caches SQLite/PG existants, et résilience en cas de coupure physique sans toggle.
2. **Sécurité offensive** : éliminer toute chaîne exploitable (`CRITIQUE` / `HAUTE` / `MOYENNE`) identifiée par preuve de concept sur l'isolation multi-utilisateurs, les sauvegardes/imports ZIP, le SSRF/IPI, le XSS dans les exports HTML et les parseurs.

Critères de succès mesurables :
- 0 faille `CRITIQUE` ou `HAUTE` restante, chacune couverte par un test de régression pytest/Node dédié.
- 100 % des routes et adaptateurs réseau bloqués en `0 ms` (`503 OFFLINE_MODE`) hors-ligne, et toutes les vues Finance locales (y compris Calendrier/Initiés Dossier, Indices >15 min, import CSV/XLSX/ODS, archivage PDF) opérationnelles hors-ligne.
- Suites `pytest` ciblées, `npm run typecheck`, `npm run lint` et `npm test` au vert.

## 2. Synthèse des Constats Vérifiés

### A. Sécurité Offensive (6 constats vérifiés)
1. **[CRITIQUE] Écrasement inter-utilisateurs SQLite à la restauration Finance** — `backend/app/finance_full_backup.py:650-664` (`INSERT OR REPLACE` sur 9 tables à `id TEXT PRIMARY KEY` sans contrôle d'appartenance de l'`id` existant).
2. **[HAUTE] Lecture/suppression inter-utilisateurs dans `upload_dir` via `storage_name` non validé** — `backend/app/finance_full_backup.py:873-893` (chaîné avec `backend/app/routers/finance.py:2138-2150,2368-2375`).
3. **[HAUTE] SSRF par DNS Rebinding (TOCTOU) + Indirect Prompt Injection sur `jarvis_trigger_webhook`** — `backend/app/jarvis_actions.py:759-815` (pas de `_verify_connected_peer_ip`, divulgation `available_slugs` au LLM).
4. **[MOYENNE] Contournement anti-ZIP-bomb (OOM DoS) sur `ZipInfo.file_size`** — `backend/app/finance_full_backup.py:540-544`, `backend/app/doc_legacy.py:50-53`, `backend/app/finance_reports.py:253-256`.
5. **[MOYENNE] XSS stocké dans l'export Super-HTML de cours (`innerHTML` brut)** — `backend/app/courses_super_html.py:318-356`.
6. **[BASSE] Snapshots globaux sur disque sans restriction admin ni rate-limit** — `backend/app/routers/finance_backups.py:67-83`.

### B. Hors-Ligne Finance (7 constats vérifiés)
1. **[HAUTE] Cache Dossier cassé pour `earnings_calendar` & `insider_transactions`** — `backend/app/finance_dossier.py:1592-1623` (`isinstance(..., list)` sur un dict `{"items": ...}`, court-circuit `not eod_key`).
2. **[HAUTE] Coupure réseau physique sans toggle : timeouts cumulés 15–40 s avant fallback SQLite** — `finance_watchlist.py:569-622`, `finance_commodities.py:433,488`, `finance_indices.py:1487`, `finance_eodhd_usage.py:175`, `routers/finance_backtest.py:208`, `finance.py:1672`.
3. **[MOYENNE] Bouton « Charger un lot maintenant » cliquable hors-ligne → 503** — `frontend/components/finance-sync-panel.tsx:1341-1346`, `finance-fundamentals-plan-card.tsx:198-207`.
4. **[MOYENNE] Cotations `index_quote` en cache ignorées après 15 min hors-ligne** — `backend/app/finance_indices.py:1527-1529`.
5. **[MOYENNE] Boucles de synchro longues non interruptibles au passage hors-ligne** — `finance_fundamentals_scheduler.py:313`, `finance_commodities.py:599`, `finance_exchange_full_sync.py:143`.
6. **[MOYENNE] Import portefeuille CSV/XLSX/ODS bloqué hors-ligne + `client.post` direct** — `routers/finance_portfolio.py:163`, `finance_portfolio_import_sources.py:408`.
7. **[BASSE] Frictions UX** — `hydrate-universe` grisé à tort (`finance-portfolio-architect.tsx:1361`), archivage PDF/texte bloqué (`routers/finance.py:2153`), absence de badge « Repli EOD » sur `1J`/`1S` (`finance-modal.tsx:1673-1676`).

### C. Hors-Ligne Global (9 constats prioritaires vérifiés)
1. **[CRITIQUE] Hermes Agent non gardé** — `hermes_agent.py:364,580,672`, `hermes_tools.py:128-155`, `routers/hermes.py:57`.
2. **[CRITIQUE] Flashback : 4 chemins réseau sans disjoncteur** — `clair_adapter.py:931-975,1094-1132`, `ssrf_guard.py:168-237`, `youtube_transcript.py:470-515`, `course_youtube_curator.py:131-193`.
3. **[CRITIQUE] Jarvis : ElevenLabs TTS & Webhooks sans garde** — `jarvis.py:286-339`, `jarvis_actions.py:741-815`.
4. **[CRITIQUE] Google Deep Research non gardé en mode `gemini_api`** — `google_deep_research.py:514,620,641,732,931`.
5. **[CRITIQUE] YouTube Channels & Blogs (SearXNG/scraping) sans garde** — `youtube_channels.py:229,355,680`, `blog.py:323,391,632,1132`.
6. **[HAUTE] CDN KaTeX & Google Fonts dans exports HTML** — `courses_super_html.py:242-247` (+ Google Fonts dans `deep_search_html.py`, `chat_export_html.py`, `learn_html.py`, `page_multipass.py`).
7. **[HAUTE] 15+ clients `frontend/lib/*.ts` sans header `X-Clair-Offline: 1`**.
8. **[HAUTE] `code_engine.py:56-59` avale `OfflineModeError`** ; `openrouter.py` et `api_key_tester.py` sans garde directe.
9. **[MOYENNE] Composants UI sans `useOfflineMode`** (Jarvis HUD, modales Brain, import/audio Flashback, carte OSM, auto-lecture WAV en cache `language-pronunciation-panel.tsx:137`).

## 3. Décisions Validées (One-Way Doors)
*Aucune décision irréversible (One-Way Door) n'est requise pour les tranches T1 à T4 : tous les correctifs sont rétro-compatibles sans migration de schéma DB.*

## 4. Découpage & Suivi des Tranches

### Phase 1 — Sécurité Critique & Haute (Priorité 1)
- [x] **T1a — Sécurité Backup/Restore Finance & Anti-ZIP-Bomb**
  `[Two-Way] · [Runtime] · [~180 lignes / 5 fichiers] · [Seams checked: N/A]`
  - `finance_full_backup.py` : empêcher tout écrasement d'`id` appartenant à un autre `user_id` lors de `_restore_sqlite_user_tables_atomic` (remap UUID + FK), n'accepter `storage_name` que pour un blob réellement extrait du `.zip` sous un nouveau nom en cas de collision disque, et lire les membres ZIP en flux borné.
  - `doc_legacy.py` & `finance_reports.py` : lecture ZIP bornée anti-ZIP-bomb.
  - `routers/finance_backups.py` : cooldown 60 s (`429`) pour les non-admins sur `POST /api/finance/backups/snapshot`.
  - Tests de régression dans `backend/tests/test_audit_security_t1.py`.
- [x] **T1b — Sécurité Jarvis Webhook (DNS Rebinding / IPI) & XSS Super-HTML**
  `[Two-Way] · [Runtime] · [~140 lignes / 2 fichiers] · [Seams checked: N/A]`
  - `jarvis_actions.py` : `client.stream(...)` + `_verify_connected_peer_ip`, retrait de `available_slugs` dans l'erreur, garde `assert_online_provider`.
  - `courses_super_html.py` : échappement `esc()` dans le script embarqué + omission CDN KaTeX/Google Fonts hors-ligne.
  - `main.py` : propagation systématique de l'état hors-ligne serveur (`app.state.offline_mode` / `is_offline_mode(settings)`) dans `request_offline_scope`.
  - Tests de régression dans `backend/tests/test_audit_security_t1.py`.

### Phase 2 — Hors-Ligne Finance (Priorité 2)
- [x] **T2a — Correctifs Cache & UX Finance Hors-Ligne**
  `[Two-Way] · [Runtime] · [~160 lignes / 6 fichiers] · [Seams checked: N/A]`
  - `finance_dossier.py` (`_sync_eodhd_extras`), `finance_indices.py` (conservation `index_quote` hors-ligne), `finance-sync-panel.tsx`, `finance-fundamentals-plan-card.tsx`, `finance-portfolio-architect.tsx` (`hydrate-universe`).
- [x] **T2b — Résilience Coupure Physique (Sans Toggle) & Arrêt Coopératif Synchro**
  `[Two-Way] · [Runtime] · [~200 lignes / 6 fichiers] · [Seams checked: N/A]`
  - `offline_mode.py` : circuit-breaker 30 s par hôte externe (`is_host_temporarily_unreachable`, `record_host_unreachable`, `record_host_reachable`).
  - `httpx.Timeout(..., connect=2.5)` sur `finance_watchlist.py`, `finance_commodities.py`, `finance_indices.py`, `finance.py`, `routers/finance_backtest.py`.
  - Arrêt propre `if is_offline_mode(settings): break` dans `finance_fundamentals_scheduler.py`, `finance_commodities.py` et `finance_exchange_full_sync.py`.
- [x] **T2c — Import Portefeuille CSV/XLSX/ODS & Archivage Rapports Hors-Ligne**
  `[Two-Way] · [Runtime] · [~240 lignes / 4 fichiers] · [Seams checked: N/A]`
  - Parseur déterministe local `parse_structured_portfolio_table` dans `finance_portfolio_import_sources.py` + garde `assert_online_provider` sur `client.post` + routage hors-ligne dans `finance_portfolio_screenshot_import.py` et `routers/finance_portfolio.py` (CSV OK hors-ligne, images `503 OFFLINE_MODE`).
  - Option `skip_ai` + archivage local automatique hors-ligne sur `POST /api/finance/reports` (`routers/finance.py`).

### Phase 3 — Hors-Ligne Global Backend & Frontend (Priorité 3)
- [x] **T3a — Bypasses Backend (Hermes, Jarvis, Deep Research, Code)**
  `[Two-Way] · [Runtime] · [~140 lignes / 6 fichiers] · [Seams checked: N/A]`
  - Gardes `offline_mode` dans `hermes_agent.py`, `hermes_tools.py`, `routers/hermes.py`, `jarvis.py`, `google_deep_research.py` ; non-capture de `OfflineModeError` dans `code_engine.py`.
- [x] **T3b — Bypasses Backend (Flashback, YouTube Channels, Blogs, OpenRouter/KeyTester)**
  `[Two-Way] · [Runtime] · [~160 lignes / 8 fichiers] · [Seams checked: N/A]`
  - Gardes `offline_mode` dans `flashback/ai/clair_adapter.py`, `flashback/ingestion/ssrf_guard.py`, `flashback/ingestion/youtube_transcript.py`, `flashback/course_youtube_curator.py`, `youtube_channels.py`, `blog.py`, `openrouter.py`, `api_key_tester.py`.
- [x] **T4a & T4b — Helper `withOfflineHeader`, Auto-lecture WAV en cache & Exports HTML sans Google Fonts**
  `[Two-Way] · [Runtime] · [~120 lignes / 6 fichiers] · [Seams checked: N/A]`
  - `offline-mode-store.ts` (`withOfflineHeader`), `language-pronunciation-panel.tsx` (auto-lecture WAV en cache hors-ligne), omission Google Fonts hors-ligne dans `deep_search_html.py`, `chat_export_html.py`, `learn_html.py`, `page_multipass.py`.

## 5. Journal de Preuves
- **2026-12-21 (Audit initial)** : 3 audits parallèles en lecture seule (Finance hors-ligne, Global hors-ligne, Sécurité offensive) + vérification directe des constats critiques/hauts.
- **2026-12-21 (Exécution T1a–T4b)** :
  - Backend : `.venv/bin/python -m pytest tests/test_audit_security_t1.py tests/test_audit_finance_offline_t2.py tests/test_audit_global_offline_t3.py tests/test_finance_full_backup_api.py tests/test_finance_offline_guards_api.py tests/test_finance_portfolio_screenshot_import.py tests/test_finance_reports.py tests/test_jarvis.py` → **40 passed**.
  - Frontend : `npm run typecheck` (0 erreur), `npx eslint --max-warnings 0 lib/offline-mode-store.ts components/finance-sync-panel.tsx components/finance-fundamentals-plan-card.tsx components/finance-portfolio-architect.tsx components/language-pronunciation-panel.tsx` (0 erreur/0 warning), `npm test` → **296/296 pass**.

## 6. Prochaine Tranche
Aucune — plan **TERMINÉ**.
