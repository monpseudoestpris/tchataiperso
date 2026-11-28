# HANDOFF.md — Routeur de Session

## 1. Aperçu du Projet
**cLAIr** (`tchataiperso`) est une plateforme de tchat IA multi-fournisseurs (Google Cloud Vertex/Gemini natif, OpenRouter, Mistral OCR/Voxtral, Ideogram, ElevenLabs, EODHD) articulée autour d'un backend **FastAPI / SQLAlchemy 2 / Alembic / SQLite WAL** (`backend/`) et d'un frontend **Next.js 16 / React 19 / TypeScript** (`frontend/`). Les concepts métier et choix d'architecture sont figés dans `GLOSSARY.md` et `docs/adr/0001..0012`.

## 2. Santé de Référence
- **Backend `pytest` complet** (`HTTPS_PROXY=http://127.0.0.1:9 HTTP_PROXY=http://127.0.0.1:9 backend/.venv/bin/python -m pytest -o pythonpath=backend backend/tests -q`) : **PASS** (`759 passed, 0 failed`).
- **Frontend `typecheck`** (`npm --prefix frontend run typecheck`) : **PASS** (`0 error`).
- **Frontend `lint` ciblé** (`frontend/node_modules/.bin/eslint -c frontend/eslint.config.mjs ... --max-warnings 0`) : **PASS** (`0 error, 0 warning` sur tous les modules récents).
- **Frontend `test`** (`npm --prefix frontend test`) : **PASS** (`77 passed, 0 failed`).
- **Frontend `build`** (`npm --prefix frontend run build`) : **PASS** (`next build` Turbopack OK, incluant `/studio/[tool]`).

## 3. Plan Actif
- Aucun (`plan/2026-11-28/portefeuille-max-lignes-et-composition-backtest.md` clôturé en `TERMINÉ`).

## 4. Travaux Ponctuels Récents
- **Capacité « Max Actions », Allocation Cash vs Réparti, Composition Dynamique & Guide d'Installation Nouvelle Machine (`plan/2026-11-28/portefeuille-max-lignes-et-composition-backtest.md`, `docs/INSTALLATION_NOUVELLE_MACHINE.md`, `TERMINÉ`)** : modules *Sprout* `backend/app/finance_backtest_portfolio.py` et `frontend/components/finance-backtest-composition.tsx` unifiant sur les 3 modes (`technical`, `fundamental`, `hybrid`) la limite `Max actions` (`capped` vs `all_eligible`), le départage par `ranking_field` avec maintien prioritaire des lignes détenues, le choix `fixed_slots` (`1 / Max`, reste en Cash) vs `redistribute` (`Poids max / ligne %`), le bandeau live de composition mark-to-market sous le curseur, la sous-courbe `Exposition %`, l'onglet historique complet `Composition`, ainsi que l'auto-détection des wheels privés dans `scripts/install.sh` (`--local`) et le guide pas-à-pas `docs/INSTALLATION_NOUVELLE_MACHINE.md`.
- **Studio de Backtesting Finance propulsé par VectorBT PRO `2026.10.5` (`plan/2026-11-28/backtesting-finance-vectorbt-pro.md`, `ADR-0012`, `TERMINÉ`)** : wheel hors-ligne propre `backend/vendor/wheels/vectorbtpro-2026.10.5-py3-none-any.whl` (ignoré par Git, `VBT_DOTENV_PATH=/dev/null`), table `FinanceBacktestStrategy` (`0039_add_finance_backtest_strategies`) + tables SQLite `finance_user_backtest_strategies` / `finance_backtest_runs`, matrices Point-in-Time sans *look-ahead bias* (`filing_date` EODHD + exécution `Open J+1`), évaluateur Python AST des `FinanceCustomIndicator`, compilateur 3 modes (*Technique*, *Fondamental Top-N*, *Mix Hybride*) avec **fréquence de décision globale configurable** (`daily`, `weekly`, `biweekly`, `monthly`, `quarterly`, `semiannual`, `annual` — défaut `monthly` en technique et `quarterly` en fondamental/hybride, jamais journalier par défaut) + convertisseur 1-clic des `FinanceSavedScreener` + Sweep 2D, sélecteur d'indices Benchmark masquable, pile de courbes synchronisées au zoom/crosshair (`FinanceBacktestCharts` + `finance_backtest_inspect.py` : Portefeuille, Cours + Overlays SMA/EMA/Bollinger, Sous-panneaux RSI/IsoPressure/Fondamentaux PIT avec lignes de seuils, Drawdown), routes `/api/finance/backtest/*`, outil Tchat `finance_run_backtest`, et **Onglet `7 · Backtest`**.
- **Sauvegarde, Nommage & Classement des « Filtres persos » dans le Screener (`plan/2026-11-28/filtres-persos-screener.md`, `TERMINÉ`)** : table `FinanceSavedScreener` (`0038`) migrant les 19 filtres Uncle Stock en filtres personnels éditables, outil IA `saved_filter` et modale `FinanceScreenerSavedModal`.
- **Explications Pédagogiques `?` & 8 Indicateurs Graphiques Quantitatifs (`Weinstein 30S`, `Minervini`, `VCP`, `TTM Squeeze`, `Mansfield RS`, `ATR 5/60`, `Frog ID`, `Amihud`)** & **Studios Autonomes Multi-Onglets `/studio/[tool]` (`ADR-0011`)**.

## 5. Risques & Blocages Connus
- **Point d'attention `run_command` sandbox** : `.env.example` déclaré en chemin relatif dans la conf sandbox locale bloque l'exécution standard sans `BypassSandbox`.
- **Dettes préexistantes (hors plan)** : erreurs/warnings ESLint anciens sur `chat-app.tsx` (`25`), `finance-modal.tsx` (`19`), `blog-modal.tsx` (`13`), `image-studio-modal.tsx` (`6`) et `settings-modal.tsx` (`1`) ; fichier vide parasite `--system-prompt=Règle absolue...` ; `OLDPROJECT.md` conservé volontairement.

## 6. Prochaine Action Immédiate
En attente de la prochaine demande utilisateur (pensez à reconstruire/relancer `clair-api` et `clair-web` sous Docker pour embarquer le wheel local `vectorbtpro-2026.10.5`, activer la migration `0039` et l'onglet `7 · Backtest`).
