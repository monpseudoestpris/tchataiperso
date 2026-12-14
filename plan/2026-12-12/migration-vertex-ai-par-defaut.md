# Plan — Migration des Défauts IA & Durcissement du Routage vers Google Cloud Vertex AI

- **Créé le** : 2026-12-12
- **Statut** : TERMINÉ

---

## 1. Demande & Objectif Vérifiable

**Intention** : Éliminer toutes les fuites et tous les défauts implicites vers **OpenRouter** (`openai/gpt-4o-mini`, `google/gemini-4-neon`, `anthropic/claude-fable-5.1`, `openai/gpt-6-astra`, `perplexity/sonar-deep-research`, `nousresearch/hermes-3-llama-3.1-405b`, `mistralai/voxtral-small-24b-2507`, `mistralai/mistral-small-3.2-24b-instruct`, presets Multi-Agents OpenAI/Anthropic/DeepSeek) ainsi que les appels Google hors Vertex (`brain_chunks.py` sur Gemini Developer API seule), afin de router le maximum d'appels IA par défaut sur **Google Cloud Vertex AI**, tout en laissant OpenRouter, Ideogram, Mistral OCR et ElevenLabs utilisables lorsqu'ils sont explicitement choisis.

**Causes racines & coutures identifiées lors de l'audit du code et des tests** :
1. **Fuite directe `openai/gpt-4o-mini`** : `Settings.summary_model` vaut `"openai/gpt-4o-mini"` dans `backend/app/config.py:523` (et `.env.example:67`), sans surcharge dans `compose.yaml`. Il est appelé en 1er choix sur 7 flux automatiques (résumés de conversations, traduction & synthèse de liens des Documents Illustrés, rapports/moat/news Finance, Chat Site) et en repli hardcodé dans 4 modules (`page_bricks.py`, `presentation_html.py`, `dynamic_component_engine.py`, `dynamic_component_wizard.py`).
2. **Fuite `google/gemini-4-neon` (et modèles Gemini 4) vers OpenRouter** :
   - Dans `compose.yaml:77`, les identifiants ADC hôte sont montés sur `/run/secrets/gcp-adc.json:ro`, mais `GOOGLE_APPLICATION_CREDENTIALS` vaut `""` par défaut (`compose.yaml:44`). Dans le conteneur, `google.auth.default()` cherche `/root/.config/gcloud/...` et échoue si `GOOGLE_APPLICATION_CREDENTIALS` n'est pas défini manuellement.
   - Contrairement aux images (`_google_image_fallback_targets`), `post_chat_completion` et `open_chat_stream` (`backend/app/google_cloud.py`) ne retentent **pas** `locations/global` (ni le suffixe `-preview`) sur un HTTP `404` régional : si `GOOGLE_CLOUD_LOCATION` est régional (ex. `europe-west1`) et `GOOGLE_CLOUD_FALLBACK_OPENROUTER=true`, un modèle servi uniquement en `global` comme `google/gemini-4-neon` bascule silencieusement sur OpenRouter.
3. **Écrasements cachés dans `compose.yaml`** : `compose.yaml:62` force `DEEP_SEARCH_PLAN_MODEL: ${DEEP_SEARCH_PLAN_MODEL:-anthropic/claude-fable-5.1}` (écrasant le défaut `google/gemini-4-argon` de `config.py:526`) et `compose.yaml:69` force `HERMES_DEFAULT_MODEL` sur `nousresearch/hermes-3-llama-3.1-405b`.
4. **Coutures de tests existants à préserver** :
   - `Settings.vision_model` doit rester `""` par défaut sur la classe Python `Settings(_env_file=None)` pour préserver le contrat testé dans `backend/tests/test_api.py:661-705` (`""` → `422`/`502` hors configuration), tandis que `compose.yaml` et `.env.example` fournissent `VISION_MODEL=google/gemini-3.8-flash` en déploiement réel.
   - Dans `backend/app/voice.py`, placer `google` **avant** `voxtral_openrouter` (ordre `auto` : `mistral` direct → `google` Vertex → `voxtral_openrouter`) supprime toute fuite STT vers OpenRouter dès que Vertex AI est actif, tout en préservant `test_voice.py:133` (`mistral` direct prioritaire si clé Mistral valide) et `test_jarvis.py:352` (repli `voxtral_openrouter` quand aucune configuration Google n'est fournie).
   - Conformément au choix utilisateur, **`default_image_model` reste `"ideogram-4-5"` en n°1** (Ideogram API directe ; les modèles d'image `google/*` restent quant à eux 100 % routés sur Vertex AI sans jamais passer par OpenRouter).

---

## 2. Deltas de Spécification (`specs/00`, `02`, `06`, `08`, `09`)

> Relire ce fichier depuis le disque après validation/édition utilisateur avant d'écrire les tests et le code, puis fusionner dans `specs/` une fois toutes les tranches vérifiées.

### `MODIFIED` — Routage LLM Hybride, Auto-Découverte ADC & Repli Intra-Vertex `global` (`specs/00-architecture.md`)
- **Auto-découverte ADC conteneur (`google_cloud.py`)** : lorsque `GOOGLE_APPLICATION_CREDENTIALS` n'est pas renseigné et que `/run/secrets/gcp-adc.json` est un fichier lisible (montage standard `compose.yaml`), `google_cloud.py` l'utilise automatiquement pour l'authentification `vertex_oauth` (et détecte `project_id` / `quota_project_id` du fichier si `GOOGLE_CLOUD_PROJECT` est absent en mode `auto`).
- **Repli intra-Vertex sur HTTP `404` (`post_chat_completion` & `open_chat_stream`)** : en mode `vertex_oauth`, si un modèle Google renvoie `HTTP 404` sur une région `loc != "global"` (ou sans suffixe `-preview` pour `gemini-3*` / `gemini-4*`), le routeur retente automatiquement sur Vertex AI `locations/global` avant tout échec (ou avant tout repli OpenRouter si `GOOGLE_CLOUD_FALLBACK_OPENROUTER=true`).
- **Défauts `compose.yaml` & `.env.example` alignés Vertex AI** : `SUMMARY_MODEL=google/gemini-3.5-flash-lite`, `DEEP_SEARCH_PLAN_MODEL=google/gemini-4-argon`, `DEEP_SEARCH_AUDIT_MODEL=google/gemini-4-neon`, `DEEP_SEARCH_ENGINE=pipeline`, `VISION_MODEL=google/gemini-3.8-flash`, `HERMES_DEFAULT_MODEL=google/gemini-4-hydrogen`, `GOOGLE_CLOUD_FALLBACK_OPENROUTER=false` (`DEFAULT_IMAGE_MODEL` conservé sur `ideogram-4-5`).

### `MODIFIED` — Modèles par Défaut Tchat, DeepSearch, Multi-Agents & Priorité STT (`specs/02-chat-messages-context.md`)
- **Défauts `Settings` (`config.py`)** :
  - `llm_models` (catalogue de secours hors-ligne) : exclusivement composé de modèles Google Vertex (`google/gemini-4-hydrogen`, `google/gemini-4-neon`, `google/gemini-3.8-flash`, `google/gemini-3.5-flash-lite`).
  - `summary_model = "google/gemini-3.5-flash-lite"` (remplace `"openai/gpt-4o-mini"`).
  - `deep_search_engine = "pipeline"` (pipeline multi-étapes Gemini + SearXNG sur Vertex AI par défaut ; `"sonar"` reste supporté sur configuration explicite) et `deep_search_audit_model = "google/gemini-4-neon"` (remplace `"openai/gpt-6-astra"`).
- **Replis internes (`providers.py`, `memory_agent.py`, `providers_study.py`)** : tous les replis secondaires codés en dur utilisent des modèles `google/gemini-*` (zéro repli implicite vers `mistralai/mistral-small-3.2-24b-instruct` ou `openai/gpt-6-astra`).
- **Équipes Multi-Agents (`multi_agent.py`, `multi-agent-modal.tsx`)** : les personas/équipes préconfigurés et suggestions de persona utilisent par défaut la gamme Vertex AI (`google/gemini-4-neon`, `google/gemini-4-hydrogen`, `google/gemini-4-argon`, `google/gemini-3.8-flash`).
- **Priorité STT en mode `auto` (`voice.py`)** : `mistral` (clé `MISTRAL_API_KEY` directe valide uniquement) → **`google` (Vertex AI / Gemini Audio)** → `voxtral_openrouter` (repli ultime uniquement si ni Mistral Direct ni Google Cloud ne sont disponibles).

### `MODIFIED` — Embeddings Deuxième Cerveau compatibles Vertex AI OAuth (`specs/06-brain-second-brain.md`)
- `embed_single_query_gemini` et `maybe_cache_gemini_embeddings` (`brain_chunks.py`) supportent en priorité **Vertex AI** (`vertex_oauth` via `get_google_cloud_access_token` et `vertex_api_key` sur `aiplatform.googleapis.com/.../publishers/google/models/{model_slug}:predict`, avec région effective repliée sur `us-central1` lorsque `GOOGLE_CLOUD_LOCATION=global`), puis replient sur Gemini Developer API (`GOOGLE_API_KEY`/`GEMINI_API_KEY`) si configurée, et retournent silencieusement `None` / `0` en mode démo ou sans accès.

### `MODIFIED` — Replis Studios Créatifs (`specs/08-creative-studios-media.md`)
- `Settings.default_image_model` est **conservé à `"ideogram-4-5"`** en n°1 (choix utilisateur) ; les modèles d'images `google/*` restent routés à 100 % sur Vertex AI.
- Les replis ultimes codés en dur dans `page_bricks.py`, `presentation_html.py`, `dynamic_component_engine.py` et `dynamic_component_wizard.py` pointent vers `google/gemini-2.5-flash`, `google/gemini-4-neon` et `google/gemini-3.8-flash` (zéro `"openai/gpt-4o-mini"` résiduel).

### `MODIFIED` — Modèle par Défaut Agent Hermes (`specs/09-hermes-mcp-integrations.md`)
- `Settings.hermes_default_model` passe de `"nousresearch/hermes-3-llama-3.1-405b"` à **`"google/gemini-4-hydrogen"`**, ce qui déclenche nativement l'exécution `local_autonomous` routée sur Vertex AI lorsque Google Cloud est actif (tout en conservant le transfert au Gateway `clair-hermes` pour les modèles non-Google ou lorsque Google Cloud est inactif).

### `ADDED` — OCR Hybride Option A : Vertex AI Gemini Vision par défaut hors Documents Illustrés (`specs/02`, `04`, `06`, `07`, `08`)
- **Documents Illustrés (`visual_documents.py`)** : conserve **Mistral OCR (`mistral-ocr-4-1`)** en moteur principal exclusif pour la découpe native des bounding boxes de schémas WebP et les annotations typées `RulebookFigureAnnotation`.
- **Module Sprout `backend/app/vertex_ocr.py`** : fournit l'extraction OCR multimodale par page via **Google Cloud Vertex AI (`google/gemini-3.8-flash`)** (manuscrit cursif, formules LaTeX, tableaux Markdown financiers, concurrence bornée `Semaphore(3)` et rendu `pypdfium2` borné).
- **Flux OCR standards (`documents.py`, `brain_io.py`, `finance_reports.py`, `courses_ingestion.py`)** : lorsque Google Cloud est actif (`resolve_google_cloud_mode(settings) is not None`), `vertex_ocr` est utilisé en **1re intention** (avec repli automatique sur Mistral OCR si `MISTRAL_API_KEY` est configurée, puis repli texte local `pypdf`). Lorsque Google Cloud n'est pas actif, le comportement Mistral OCR existant est intégralement préservé.

### Critères d'Acceptation Vérifiables
- [ ] Avec Google Cloud actif (`vertex_oauth` ou `vertex_api_key`) et `LLM_API_KEY` renseignée, aucun appel par défaut (résumé tchat, traduction/liens Visual Docs, rapports/moat/news Finance, DeepSearch par défaut, audit DeepSearch, Hermes par défaut, Multi-Agents presets, STT `auto` sans clé Mistral directe, studios Pages/Présentations/Composants) n'envoie de requête à `openrouter.ai`.
- [ ] En mode `vertex_oauth` avec `GOOGLE_CLOUD_LOCATION=europe-west1` (et même avec `GOOGLE_CLOUD_FALLBACK_OPENROUTER=true`), un HTTP `404` régional sur `google/gemini-4-neon` (en `post_chat_completion` comme en `open_chat_stream`) retente automatiquement `locations/global` sur Vertex AI et réussit sans basculer sur OpenRouter.
- [ ] Lorsque `GOOGLE_APPLICATION_CREDENTIALS` est vide mais qu'un fichier ADC valide existe à `/run/secrets/gcp-adc.json` (cas conteneur Docker), `resolve_google_cloud_mode` et `get_google_cloud_access_token` activent `vertex_oauth` automatiquement.
- [ ] En mode `STT_PROVIDER=auto` avec `LLM_API_KEY` (OpenRouter) **et** Google Cloud Vertex AI actifs (sans `MISTRAL_API_KEY` valide), `/api/voice/transcribe` choisit `provider == "google"` (Vertex AI) et jamais `voxtral_openrouter`.
- [ ] `embed_single_query_gemini` et `maybe_cache_gemini_embeddings` (`brain_chunks.py`) génèrent et mettent en cache les vecteurs `768d` via Vertex AI `:predict` en mode `vertex_oauth` sans nécessiter `GOOGLE_API_KEY`.
- [ ] Lorsque Google Cloud est actif sans `MISTRAL_API_KEY`, l'upload d'un PDF scanné / image dans Pièces jointes (`documents.py`), Deuxième Cerveau (`brain_io.py`), Rapports Financiers (`finance_reports.py`) et Studio Cours (`courses_ingestion.py`) réussit via `vertex_ocr.py` (`google/gemini-3.8-flash`), tandis que `visual_documents.py` conserve Mistral OCR.
- [ ] Toutes les suites de tests backend et frontend existantes + nouveaux tests de non-régression passent au vert (`pytest`, `npx tsc --noEmit`, `npx eslint`, `node --test`).

---

## 3. Décisions Validées (One-Way Doors)

1. **DeepSearch par défaut (`VALIDÉ`)** : basculer `DEEP_SEARCH_ENGINE` de `"sonar"` (Perplexity via OpenRouter) vers `"pipeline"` (pipeline multi-étapes Gemini Vertex AI + SearXNG local), tout en gardant `google/deep-research-preview-04-2026` (Interactions API Vertex) et `sonar` disponibles à la demande.
2. **Image par défaut (`VALIDÉ`)** : **conserver `"ideogram-4-5"` en n°1** (`DEFAULT_IMAGE_MODEL=ideogram-4-5`), tandis que Nano Banana 3 et les modèles `google/*` restent disponibles et routés exclusivement sur Vertex AI.
3. **API tierces & OCR Hybride Option A (`VALIDÉ`)** : **ElevenLabs** conservé pour SFX/Musique ; **Mistral OCR** conservé sur **Documents Illustrés** (découpe native des figures WebP) ; **Vertex AI Gemini 3.8 Flash (`vertex_ocr.py`)** activé en priorité sur les flux OCR texte/tableaux/manuscrit (**Pièces jointes Tchat**, **Deuxième Cerveau**, **Rapports Financiers PDF**, **Studio Cours**) dès que Google Cloud est actif, avec repli Mistral OCR / `pypdf`.
4. **Vérification manuelle côté `~/.secrets/.env` de l'utilisateur** *(fichier jamais lu ni modifié par l'agent)* : après déploiement, vérifier qu'aucune ancienne ligne `SUMMARY_MODEL=openai/gpt-4o-mini`, `DEFAULT_MODEL=openai/gpt-4o-mini`, `VISION_MODEL=openai/...`, `DEEP_SEARCH_ENGINE=sonar` ou `GOOGLE_CLOUD_FALLBACK_OPENROUTER=true` ne subsiste dans `~/.secrets/.env`.

---

## 4. Découpage & Suivi des Tranches

- [x] **T1 — Durcissement Routage Vertex AI (`google_cloud.py`) : auto-découverte ADC `/run/secrets/gcp-adc.json`, repli `locations/global` sur HTTP `404` (sync & stream) & alignement `compose.yaml` / `.env.example`**
  `[One-Way] · [Runtime] · [~170 lines / 3 files] · [Seams checked: Yes]`
  - Fichiers : `backend/app/google_cloud.py`, `compose.yaml`, `.env.example`.
  - Tests : `backend/tests/test_google_cloud.py` (repli régional `404` → `global` sur `post_chat_completion` et `open_chat_stream` sans fuite OpenRouter, auto-détection fichier ADC conteneur) + validation syntaxique `compose.yaml` sans affichage d'environnement.

- [x] **T2a — Bascule des Défauts Configuration, Résumés, DeepSearch/Audit & Hermes vers Vertex AI**
  `[One-Way] · [Runtime] · [~100 lines / 5 files] · [Seams checked: Yes]`
  - Fichiers : `backend/app/config.py`, `backend/app/providers.py`, `backend/app/routers/messages.py`, `backend/app/routers/hermes.py`, `backend/app/fact_verifier.py`.
  - Tests : `backend/tests/test_google_cloud.py`, `backend/tests/test_providers.py`, `backend/tests/test_api.py`, `backend/tests/test_hermes.py`, `backend/tests/test_deep_search.py`, `backend/tests/test_fact_verifier.py`.

- [x] **T2b — Suppression des Replis Résiduels `gpt-4o-mini` / `mistral-small` dans les Studios**
  `[Two-Way] · [Runtime] · [~35 lines / 6 files] · [Seams checked: Yes]`
  - Fichiers : `backend/app/page_bricks.py`, `backend/app/presentation_html.py`, `backend/app/dynamic_component_engine.py`, `backend/app/dynamic_component_wizard.py`, `backend/app/memory_agent.py`, `backend/app/providers_study.py`.
  - Tests : `backend/tests/test_pages.py`, `backend/tests/test_presentation_html.py`, `backend/tests/test_dynamic_component_engine.py`, `backend/tests/test_memory_agent.py`, `backend/tests/test_study_material.py`.

- [x] **T3 — Priorité STT Vertex AI (`voice.py`), Embeddings Brain sur Vertex AI `:predict` (`brain_chunks.py`) & Presets Multi-Agents (`multi_agent.py`, `multi-agent-modal.tsx`)**
  `[Two-Way] · [Runtime] · [~190 lines / 4 files] · [Seams checked: Yes]`
  - Fichiers : `backend/app/voice.py`, `backend/app/brain_chunks.py`, `backend/app/multi_agent.py`, `frontend/components/multi-agent-modal.tsx`.
  - Tests : `backend/tests/test_voice.py`, `backend/tests/test_jarvis.py`, `backend/tests/test_brain_chunks.py`, `backend/tests/test_multi_agent.py`, `npx tsc --noEmit`, `npx eslint`.

- [x] **T4 — OCR Hybride Option A (`vertex_ocr.py`) sur Pièces jointes, Brain, Rapports Finance & Cours (Mistral OCR conservé sur Visual Docs) + Fusion `specs/` & `HANDOFF.md`**
  `[One-Way] · [Runtime] · [~220 lines / 5 files + specs] · [Seams checked: Yes]`
  - Nouveau module Sprout `backend/app/vertex_ocr.py` + branchements dans `backend/app/documents.py`, `backend/app/brain_io.py`, `backend/app/finance_reports.py`, `backend/app/courses_ingestion.py`.
  - Tests : `backend/tests/test_vertex_default_migration.py`, non-régression `test_api.py`, `test_brain_io.py`, `test_finance_reports.py`, `test_courses_ingestion.py`, `test_visual_documents.py`, puis fusion des deltas dans `specs/00`, `02`, `04`, `06`, `07`, `08`, `09` et mise à jour finale `HANDOFF.md`.

---

## 5. Journal de Preuves

- **T1 (`2026-12-12`)** :
  - Fichiers modifiés : `backend/app/google_cloud.py`, `compose.yaml`, `.env.example`, `backend/tests/test_vertex_default_migration.py`.
  - Commandes : `cd backend && PYTHONPATH=. .venv/bin/pytest tests/test_vertex_default_migration.py tests/test_google_cloud.py` (`16 passed`) + `yaml.safe_load(compose.yaml)` (`OK`).
- **T2a (`2026-12-12`)** :
  - Fichiers modifiés : `backend/app/config.py`, `backend/app/providers.py`, `backend/app/routers/messages.py`, `backend/app/routers/hermes.py`, `backend/app/fact_verifier.py`.
  - Commandes : `pytest tests/test_vertex_default_migration.py tests/test_providers.py tests/test_api.py tests/test_hermes.py tests/test_deep_search.py tests/test_fact_verifier.py` (`250 passed`, 0 régression sur le diff).
- **T2b (`2026-12-12`)** :
  - Fichiers modifiés : `backend/app/page_bricks.py`, `backend/app/presentation_html.py`, `backend/app/dynamic_component_engine.py`, `backend/app/dynamic_component_wizard.py`, `backend/app/memory_agent.py`, `backend/app/providers_study.py`.
  - Commandes : `pytest tests/test_pages.py tests/test_presentation_html.py tests/test_dynamic_component_engine.py tests/test_memory_agent.py tests/test_study_material.py tests/test_google_cloud.py` (`64 passed`).
- **T3 (`2026-12-12`)** :
  - Fichiers modifiés : `backend/app/voice.py`, `backend/app/brain_chunks.py`, `backend/app/multi_agent.py`, `frontend/components/multi-agent-modal.tsx`.
  - Commandes : `pytest tests/test_vertex_default_migration.py tests/test_voice.py tests/test_jarvis.py tests/test_brain_chunks.py tests/test_multi_agent.py` (`34 passed`) ; `cd frontend && npx tsc --noEmit && npx eslint components/multi-agent-modal.tsx` (`0 erreur`).
- **T4 (`2026-12-12`)** :
  - Fichiers créés/modifiés : `backend/app/vertex_ocr.py`, `backend/app/documents.py`, `backend/app/brain_io.py`, `backend/app/finance_reports.py`, `backend/app/courses_ingestion.py`, `specs/00`, `02`, `04`, `06`, `07`, `08`, `09`, `HANDOFF.md`.
  - Commandes : `pytest tests/test_vertex_default_migration.py tests/test_finance_reports.py tests/test_courses_ingestion.py tests/test_brain_io.py tests/test_visual_documents.py` (`42 passed`).

---

## 6. Prochaine Tranche

Aucune (plan **TERMINÉ**).
