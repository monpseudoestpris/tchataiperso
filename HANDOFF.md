# HANDOFF.md — Routeur de Session

## 1. Aperçu du Projet
**cLAIr** (`tchataiperso`) est une plateforme de tchat IA multi-fournisseurs (Google Cloud Vertex/Gemini natif, OpenRouter, Mistral OCR/Voxtral, Ideogram, ElevenLabs, EODHD) articulée autour d'un backend **FastAPI / SQLAlchemy 2 / Alembic / SQLite WAL** (`backend/`) et d'un frontend **Next.js 16 / React 19 / TypeScript** (`frontend/`). Les concepts métier et choix d'architecture sont figés dans `GLOSSARY.md` et `docs/adr/0001..0011`.

## 2. Santé de Référence
- **Backend `pytest` complet** (`HTTPS_PROXY=http://127.0.0.1:9 HTTP_PROXY=http://127.0.0.1:9 backend/.venv/bin/python -m pytest -o pythonpath=backend backend/tests -q`) : **PASS** (`748 passed, 0 failed`).
- **Frontend `typecheck`** (`npm --prefix frontend run typecheck`) : **PASS** (`0 error`).
- **Frontend `lint` ciblé** (`cd frontend && ./node_modules/.bin/eslint -c eslint.config.mjs ... --max-warnings 0`) : **PASS** (`0 error, 0 warning` sur tous les modules récents).
- **Frontend `test`** (`npm --prefix frontend test`) : **PASS** (`76 passed, 0 failed`).
- **Frontend `build`** (`npm --prefix frontend run build`) : **PASS** (`next build` Turbopack OK, incluant `/studio/[tool]`).

## 3. Plan Actif
- Aucun (`plan/2026-11-28/filtres-persos-screener.md` clôturé en `TERMINÉ`).

## 4. Travaux Ponctuels Récents
- **Sauvegarde, Nommage & Classement des « Filtres persos » dans le Screener (`plan/2026-11-28/filtres-persos-screener.md`, `TERMINÉ`)** : table ORM `FinanceSavedScreener` (`0038_add_finance_saved_screeners`) + miroir SQLite `finance_user_saved_screeners` (`ADR-0001`), module Sprout `finance_saved_screeners.py` & routes `/api/finance/screener/saved-filters*` migrant automatiquement les **19 filtres « Autres » (Uncle Stock)** en filtres personnels éditables pré-classés en 4 catégories (*Baggers & Multibaggers*, *Deep Value & NCAV*, *Conquérir la Bourse*, *Qualité & Greenblatt*), outil IA `finance_screener_query` (`saved_filter`), et modale `FinanceScreenerSavedModal` (sauvegarde complète, catégories libres, favoris `★`, ordre `↑/↓`, non-résurrection après suppression).
- **Explications Pédagogiques Détaillées `?` sur Tous les Indicateurs Techniques (`plan/2026-11-28/explications-detaillees-indicateurs-techniques.md`, `TERMINÉ`)** & **8 Indicateurs Graphiques Quantitatifs & Phases de Weinstein (`plan/2026-11-28/indicateurs-graphiques-quant-tv-chart.md`, `TERMINÉ`)**.
- **Guide HTML 4/4 « Algorithmes de Screening » & Extension Quantitative/Technique du Screener (`plan/2026-11-28/guide-algos-screening-et-screener-quant.md`, `TERMINÉ`)** & **Studios Autonomes Multi-Onglets `/studio/[tool]` (`ADR-0011`)**.
- **Screener Multi-Marchés, 24 Presets Quantitatifs & 508 Paramètres (`plan/2026-11-27/screener-multi-marches-et-presets-quant.md`, `TERMINÉ`)** & **Mode Jarvis (`ADR-0010`)** & **Fabrique « Mes Composants » (`ADR-0009`)**.

## 5. Risques & Blocages Connus
- **Point d'attention `run_command` sandbox** : `.env.example` déclaré en chemin relatif dans la conf sandbox locale bloque l'exécution standard sans `BypassSandbox`.
- **Dettes préexistantes (hors plan)** : erreurs/warnings ESLint anciens sur `chat-app.tsx` (`25`), `finance-modal.tsx` (`19`), `blog-modal.tsx` (`13`), `image-studio-modal.tsx` (`6`) et `settings-modal.tsx` (`1`) ; fichier vide parasite `--system-prompt=Règle absolue...` ; `OLDPROJECT.md` conservé volontairement.

## 6. Prochaine Action Immédiate
En attente de la prochaine demande utilisateur (pensez à relancer/reconstruire `clair-api` et `clair-web` sous Docker pour activer la migration `0038` et l'onglet « Filtres persos »).
