# Plan · Adoption ciblée de `google/gemini-decision-2` (Decisions API)

- **Créé le** : 2026-12-21
- **Statut** : EN PAUSE *(plan conservé suite à l'audit ; exécution reportée à une session ultérieure)*

---

## 1. Demande & Objectif Vérifiable

Auditer l'ensemble des composants de **clAIr** pouvant tirer parti de **`google/gemini-decision-2`** (adaptateur déjà en place dans `backend/app/google_decision.py`, utilisé par `book_probe.py` et `book_sources_jobs.py`) afin d'obtenir :
- **0 token de sortie** (latence et coût réduits sur les décisions/classifications fréquentes),
- **probabilités calibrées** (`noul` `[0..1]`, `choice` + `confidence`, `score`) pour remplacer les heuristiques JSON fragiles,
- **repli strict garanti** vers le modèle décisionnel configuré (`web_search_decision_model`) ou l'heuristique locale lorsque Google Cloud est inactif, en échec ou en `DEMO_MODE`,
- **respect strict du Mode Hors-Ligne** (`assert_online_provider` / `HTTP 503 OFFLINE_MODE`), sans aucune régression des tests existants.

### Composants explicitement hors périmètre (inadaptés à `gemini-decision-2`)
- `classify_conversation()` (`providers.py:1137`) : nécessite la génération libre d'un titre et de mots-clés.
- `route_visual_doc_pages_via_toc()` (`visual_doc_retrieval.py:258`) et `analyze_express_capture()` (`brain_triage.py:385`) : génèrent des mots-clés/titres/tags libres.
- `_plan_combined_tools_via_json_router()` / `_plan_finance_tools_via_json_router()` : synthétisent des arguments d'outils dynamiques.
- Corrections pédagogiques ouvertes (`evaluate_blank_page`, `grade_single_question`, `evaluate_submission`) : nécessitent un feedback rédigé.
- Flux multimodaux Vision/Audio (`finance_portfolio_screenshot_import.py`, `language_pronunciation.py`).

---

## 2. Décisions Validées (One-Way Doors)

Aucun One-Way Door (aucune migration DB, aucun changement de contrat API public) : toutes les tranches sont **Two-Way** et conservent un repli transparent vers les chemins existants.

Invariants retenus :
1. `call_gemini_decision_2()` n'est invoqué que si `not settings.demo_mode` et `resolve_google_cloud_mode(settings) is not None`.
2. Toute erreur fournisseur (`ProviderError`, `httpx.HTTPError`) bascule proprement sur le repli LLM (`web_search_decision_model`) ou l'heuristique locale ; `OfflineModeError` est toujours propagé.
3. Les coutures de test (`monkeypatch` sur `decide_web_search`, `judge_source_relevance`, etc. dans `test_providers.py`, `test_source_filter.py`, `test_api.py`, `test_chat_studio_tools.py`, `test_finance_chat_agent.py`) restent intactes.

---

## 3. Découpage & Suivi des Tranches

- [ ] **T1 — Tchat · Arbitrage Recherche Web Automatique (`decide_web_search`)**
  `[Two-Way] · [Runtime] · [~120 lines / 2 files] · [Seams checked: Yes]`
  - **Cibles** : `backend/app/providers.py` (`decide_web_search`, L606–690), `backend/tests/test_providers.py`.
  - **Mécanisme** : 1 question `noul` (`needs_web_search`, seuil calibré `>= 0.55`) + 1 question `choice` (`criterion` sur les 8 critères) ; repli identique vers `web_search_decision_model` puis `_heuristic_decision`.
  - **Coutures vérifiées** : `test_providers.py`, `test_api.py`, `test_chat_studio_tools.py`, `test_finance_chat_agent.py`.

- [ ] **T2 — Documents Illustrés · Cache Sémantique Q&R & Détection de Langue**
  `[Two-Way] · [Runtime] · [~110 lines / 3 files] · [Seams checked: Yes]`
  - **Cibles** : `backend/app/visual_doc_qa.py` (`_semantic_judge_match`, L205–266), `backend/app/visual_doc_translate.py` (`detect_document_matches_language`, L109–156), tests dédiés.
  - **Mécanisme** :
    - Cache Q&R : `choice` (`options: ["none", "1", "2", …]`) comparant la `confidence` calibrée à `SEMANTIC_CONFIDENCE_THRESHOLD`.
    - Détection langue : `noul` (`same_language`, seuil `>= 0.70`) avant traduction page par page.

- [ ] **T3 — Studio Cours (Flashback) · Routeur de Complexité & Pré-filtre YouTube**
  `[Two-Way] · [Runtime] · [~130 lines / 3 files] · [Seams checked: Yes]`
  - **Cibles** : `backend/app/flashback/ai/chat_triage.py` (`classify_and_route_chat_question`, L187–260), `backend/app/flashback/course_youtube_curator.py` (`evaluate_youtube_candidate_with_llm`, L221–295), tests dédiés.
  - **Mécanisme** :
    - Triage tuteurs : `choice` (`options: ["fast", "standard", "deep"]`) avec repli `vertex.generate_text` puis heuristique.
    - Curation YouTube : fast-path gate `noul` (`covers_key_point`) + `score` (`relevance`) pour rejeter les vidéos hors-sujet avant de générer résumé + moments clés.

- [ ] **T4 — Deep Search & Mode Apprendre · Scoring de Pertinence des Sources**
  `[Two-Way] · [Runtime] · [~140 lines / 2 files] · [Seams checked: Yes]`
  - **Cibles** : `backend/app/providers.py` (`judge_source_relevance`, L3396–3457), `backend/tests/test_source_filter.py`.
  - **Mécanisme** : évaluation par lots multi-questions `score` / `choice: ["0","1","2","3"]` (remplace `google/gemini-3.8-flash` sur le chemin Google Cloud), repli intact vers `post_chat_completion` puis `_lexical_relevance_fallback`.
  - **Coutures vérifiées** : `test_source_filter.py`.

- [ ] **T5 *(optionnel)* — Fast-Path Gates Mémoire/Topics & Finance Journal**
  `[Two-Way] · [Runtime] · [~130 lines / 4 files] · [Seams checked: Yes]`
  - **Cibles** : `backend/app/memory_agent.py` (`analyze_memories_with_agent`, L173–240), `backend/app/topic_agent.py` (`process_topic_turn`, L132), `backend/app/finance_journal.py` (pertinence SearXNG + sentiment `bullish | neutral | bearish`), tests dédiés.
  - **Option ultérieure (hors T5)** : filet de sécurité sémantique sur `detect_studio_tool_domains()` (`chat_studio_agent.py`), `should_enable_finance_tools()` (`finance_chat_agent.py`) et `evaluate_node()` (`deep_search.py` / `learn_mode.py`).

---

## 4. Journal de Preuves

- **2026-12-21 (Audit uniquement, 0 fichier applicatif modifié)** :
  - Inspection de `google_decision.py`, `book_probe.py`, `book_sources_jobs.py` et cartographie complète des appels `web_search_decision_model` / `search_query_model` / `post_chat_completion` sur `backend/app/` et `backend/app/flashback/`.
  - Vérification des coutures de tests dans `backend/tests/` (`test_providers.py`, `test_source_filter.py`, `test_api.py`, `test_chat_studio_tools.py`, `test_finance_chat_agent.py`).

---

## 5. Prochaine Tranche

**`T1` — Tchat · Arbitrage Recherche Web Automatique (`decide_web_search`)** lorsque l'utilisateur décidera de reprendre ce plan.
