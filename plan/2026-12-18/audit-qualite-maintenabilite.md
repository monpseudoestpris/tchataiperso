# Plan — Audit Complet Qualité, Lisibilité, Maintenabilité, Nommage & Commentaires

Créé le : 2026-12-18 · Statut : TERMINÉ (Phase A + Phase B Vagues 1, 2 & 3 intégralement livrées et vérifiées)

## 1. Demande & Objectif Vérifiable
Réaliser un audit complet (Phase A, lecture seule) de la base de code **clAIr** (`backend/app/` + `frontend/`, 478 641 LOC, 835 fichiers) sur 5 axes : qualité de code, lisibilité, maintenabilité, nommage des fonctions/fichiers et commentaires/docstrings.
Critères de succès vérifiés :
- Zéro modification du code source (`backend/`, `frontend/`) pendant la Phase A (`git status --short` propre hors `plan/` et `HANDOFF.md`).
- Chaque constat `P0 / P1 / P2` est étayé par un fichier, un numéro de ligne exact et une lecture directe du code.
- Cartographie complète des `seams` (`monkeypatch`, `mock.patch`, `fs.readFileSync`) pour chaque cible de remédiation.
- Livraison du rapport d'audit complet (`walkthrough.md`) et du backlog de 15 sous-tranches Phase B (`B-D1-1` à `B-D5-3`).

## 2. Décisions Validées (One-Way Doors)
- **1A — Périmètre immédiat** : Phase A complète en lecture seule d'abord, puis validation utilisateur avant toute remédiation Phase B.
- **2A — Couverture des domaines** : Audit exhaustif des 5 domaines (`D1` à `D5`).
- **3A — Politique de renommage** : Signaler et documenter les écarts de nommage à fort churn (`92` fichiers `PascalCase`/`camelCase` dans `flashback/` & `diagrams/`, symboles publics patchés en tests) sans renommage massif ; réserver les renommages Phase B aux symboles internes sans risque de régression.

## 3. Découpage & Suivi des Tranches

### Phase A — Audit Complet en Lecture Seule
- [x] `T0` — Collecte automatisée approfondie (AST Python + AST TypeScript/TSX + cartographie des seams tests)
  `[Two-Way] · [Static] · [~0 lines prod / 0 files prod] · [Seams checked: Yes]`
- [x] `T1a` — Audit Domaine D1 : Cœur Tchat, Providers, Jarvis, Arène, Hermes & Infra
  `[Two-Way] · [Static] · [~0 lines prod / 0 files prod] · [Seams checked: Yes]`
- [x] `T1b` — Audit Domaine D2 : Finance (Entrepôt, Screener, Dossier, Valorisations, Portefeuille, Backtest)
  `[Two-Way] · [Static] · [~0 lines prod / 0 files prod] · [Seams checked: Yes]`
- [x] `T1c` — Audit Domaine D3 : Studio Cours (Flashback) & Schémas Scientifiques
  `[Two-Way] · [Static] · [~0 lines prod / 0 files prod] · [Seams checked: Yes]`
- [x] `T1d` — Audit Domaine D4 : Deuxième Cerveau (Brain), Studio Langues & Studio Code
  `[Two-Way] · [Static] · [~0 lines prod / 0 files prod] · [Seams checked: Yes]`
- [x] `T1e` — Audit Domaine D5 : Studios Créatifs & Médias (Pages, Composants, Docs Illustrés, Présentations, Audio/Images/Vidéos/Blogs)
  `[Two-Way] · [Static] · [~0 lines prod / 0 files prod] · [Seams checked: Yes]`
- [x] `T2` — Synthèse complète, scorecard, guide nommage/commentaires & backlog Phase B (15 sous-tranches)
  `[Two-Way] · [Static] · [~0 lines prod / 0 files prod] · [Seams checked: Yes]`

### Phase B — Backlog de Remédiation
- [x] `B-D3-1` — Corriger fallback P0 clonage inter-utilisateurs `bridges_service.py` + `except Exception` silencieux `clair_adapter.py`/`oscours_engine.py`
  `[Two-Way] · [Runtime] · [~180 lines / 4 files] · [Seams checked: Yes]`
- [x] `B-D4-1` — Corriger oubli `is_offline_mode`, double parsing PDF et 13 `except Exception` silencieux dans `brain_io.py`
  `[Two-Way] · [Runtime] · [~240 lines / 3 files] · [Seams checked: Yes]`
- [x] `B-D2-1` — Typer/logger `except Exception` silencieux (`finance_annual_store.py`, `finance_screener.py`, `finance_warehouse.py`) + lever 2 `# type: ignore`
  `[Two-Way] · [Runtime] · [~180 lines / 4 files] · [Seams checked: Yes]`
- [x] `B-D1-1` — Durcir `except Exception` silencieux D1 (`config.py`, `api_key_vault.py`, `deep_search.py`, `arena_engine.py`, `chat_studio_tools.py`) + `monClair`→`clAIr` + correctif `shutdown_finance_worker(wait=True)` dans `routers/system.py:306`
  `[Two-Way] · [Runtime] · [~120 lines / 6 files] · [Seams checked: Yes]`
- [x] `B-D5-1` — Relancer bugs Python dans `page_generator.py`, typer `except` D5, durcir iframe `visual-doc-modal.tsx:1749` + docstring FR `create_visual_doc`
  `[Two-Way] · [Runtime] · [~180 lines / 6 files] · [Seams checked: Yes]`
- [x] `B-DOC-1` — Documenter exception `3A` + règles arité/commentaires dans `CODING_STANDARDS.md` + docstrings FR d'invariants sur 5 monolithes cœur
  `[Two-Way] · [Static] · [~250 lines / 6 files] · [Seams checked: N/A]`
- [x] `B-D2-2` — Tables de dispatch pures pour `_compute_technical_feature_matrix` (depth 23 → 3) et `eval_node` (depth 15 → 3) + docstrings PIT + retrait 6 `# type: ignore`
  `[Two-Way] · [Static] · [~350 lines / 2 files] · [Seams checked: Yes]`
- [x] `B-D5-2` — Unifier défauts divergents via `PageGenerationOptions` (`page_options.py`) dans `page_service.py` & `page_generator.py` + `monClair`→`clAIr`
  `[Two-Way] · [Static] · [~140 lines / 3 files] · [Seams checked: Yes]`
- [x] `B-D2-3` — Introduire `ScreenerQueryParams` + extraire DDL/migrations WAL `finance_warehouse_schema.py`
  `[Two-Way] · [Static] · [~420 lines / 3 files] · [Seams checked: Yes]`
- [x] `B-D4-3` — Extraire `useBrainNoteDraft`, `useBrainModals` et `resolveBrainInitialState` (`lib/use-brain-studio-state.ts`) hors de `brain-studio.tsx` (1 446 L → 1 419 L)
  `[Two-Way] · [Static] · [~140 lines / 2 files] · [Seams checked: Yes]`
- [x] `B-D1-2` — Extraire feuille `providers_web_search.py` depuis `providers.py` (−387 L, façade monkeypatch préservée)
  `[Two-Way] · [Static] · [~420 lines / 2 files] · [Seams checked: Yes]`
- [x] `B-D1-3` — `ContextBuildOptions` immuable rétro-compatible dans `context.py` + docstring FR `build_context`
  `[Two-Way] · [Static] · [~50 lines / 1 file] · [Seams checked: Yes]`
- [x] `B-D3-2` — Extraire `editorial_markdown_renderer.py` hors de `editorial_prestige.py` (−393 L, façade inchangée)
  `[Two-Way] · [Static] · [~410 lines / 2 files] · [Seams checked: Yes]`
- [x] `B-D3-3` — Créer `frontend/lib/safe-storage.ts` (invariant CSP `ADR-0006`) et remplacer les `catch {}` `localStorage` dans `WorkshopsPanel.tsx`
  `[Two-Way] · [Static] · [~55 lines / 2 files] · [Seams checked: Yes]`
- [x] `B-D5-3` — Extraire `useWebPageForm` et `useWebPageWizard` (`frontend/lib/use-web-page-form.ts`, 31 `useState`) hors de `web-page-modal.tsx`
  `[Two-Way] · [Static] · [~130 lines / 2 files] · [Seams checked: Yes]`

## 4. Journal de Preuves
- `T0` : Scan AST Python (`366` fichiers, `230 333 LOC`, `0` 2-cycles d'imports, `135` `except Exception` silencieux, `221` cibles `monkeypatch`) et AST TypeScript/TSX via compilateur `typescript` (`469` fichiers, `248 308 LOC`, `0` `any`, `0` `@ts-ignore`, `130` `catch {}` vides, `40` composants ≥ 20 `useState`).
- `T1a`–`T1e` : Audits approfondis en lecture seule des 5 domaines (`D1` Cœur/Agents, `D2` Finance, `D3` Flashback/Schémas, `D4` Brain/Langues/Code, `D5` Studios Créatifs/Médias) avec lecture directe des lignes citées et vérification des `seams` dans `backend/tests/` et `frontend/tests/`.
- `T2` : Rapport consolidé livré dans `walkthrough.md` ; `git status --short` vérifié (0 fichier source modifié).
- `B-D3-1` : `bridges_service.py`, `clair_adapter.py`, `oscours_engine.py` — `test_flashback_foundation.py` + `test_flashback_oscours.py` + `test_flashback_t4_bridges.py` verts après correctif `routers/system.py:306`.
- `B-D4-1` : `brain_io.py` — `.venv/bin/python -m pytest tests/test_offline_studios_and_brain.py tests/test_brain_phase5.py tests/test_brain_tags_regression.py tests/test_security_audit_t2.py -q` → **14 passed**.
- `B-D2-1` : `finance_annual_store.py`, `finance_screener.py`, `finance_warehouse.py`, `finance_backtest_factors.py` — `.venv/bin/python -m pytest tests/test_finance_screener.py tests/test_finance_backtest_api.py tests/test_finance_user_backup.py tests/test_finance_intrinsic.py -q` → **23 passed**.
- `B-D1-1` : `config.py`, `api_key_vault.py`, `deep_search.py`, `arena_engine.py`, `chat_studio_tools.py`, `context.py`, `routers/system.py`, `tests/test_deep_search.py` — `.venv/bin/python -m pytest tests/test_flashback_foundation.py tests/test_deep_search.py tests/test_chat_studio_tools.py tests/test_api_key_vault.py tests/test_audit_vague1_robustness.py -q` → **31 passed** (`11 + 18 + 2` dont `test_audit_vague1_robustness.py` `2 passed`).
- `B-D5-1` : `page_generator.py`, `page_bricks.py`, `blog.py`, `visual_documents.py`, `routers/visual_docs.py`, `frontend/components/visual-doc-modal.tsx` — `.venv/bin/python -m pytest tests/test_pages.py tests/test_blogs.py tests/test_visual_documents.py -q` → **62 passed** ; `npm run typecheck && npx eslint components/visual-doc-modal.tsx --max-warnings 0` → **0 erreur / 0 warning**.
- `B-DOC-1` : `CODING_STANDARDS.md`, `brain_index.py`, `google_cloud.py`, `routers/messages.py`, `providers_images.py`, `routers/sounds.py` — documentation statique d'invariants FR et exception `3A`.
- `B-D2-2` : `finance_backtest_factors.py`, `finance_backtest_ast.py` — `.venv/bin/python -m pytest tests/test_finance_backtest_api.py tests/test_finance_backtest_engine.py -q` → **7 passed**.
- `B-D5-2` + `B-D2-3` : `page_options.py`, `page_service.py`, `page_generator.py`, `finance_warehouse_schema.py`, `finance_warehouse.py`, `finance_screener.py` — `.venv/bin/python -m pytest tests/test_pages.py tests/test_finance_screener.py tests/test_finance_user_backup.py -q` → **33 passed**.
- `B-D4-3` : `frontend/lib/use-brain-studio-state.ts`, `frontend/components/brain-studio.tsx` — `npm run typecheck` **0 erreur**, `npx eslint components/brain-studio.tsx lib/use-brain-studio-state.ts --max-warnings 0` **0 erreur / 0 warning**, `node --test tests/brain-studio.test.mjs tests/offline-mode-global.test.mjs` → **10/10 pass**.
- `B-D1-2` + `B-D1-3` : `providers_web_search.py`, `providers.py`, `context.py` — `.venv/bin/python -m pytest tests/test_providers.py -q` → **144 passed**.
- `B-D3-2` : `editorial_markdown_renderer.py`, `editorial_prestige.py` — `.venv/bin/python -m pytest tests/test_flashback_t2_ingestion_workspace.py tests/test_flashback_foundation.py -q` → **15 passed**.
- `B-D3-3` + `B-D5-3` : `frontend/lib/safe-storage.ts`, `frontend/lib/use-web-page-form.ts`, `frontend/components/flashback/WorkshopsPanel.tsx`, `frontend/components/web-page-modal.tsx` — `npm run typecheck` **0 erreur**, `eslint --max-warnings 0` **0 erreur / 0 warning**, `npm test` → **296/296 pass**.

## 5. Prochaine Tranche
Aucune — plan **TERMINÉ** (`T0`–`T2` + 15 sous-tranches Phase B `B-D1-1` à `B-D5-3` livrées).
