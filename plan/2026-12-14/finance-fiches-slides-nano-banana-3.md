# Plan — Fiches Slides Finance (Gemini 4 Neon + Nano Banana 3)

- **Créé le** : 2026-12-14
- **Statut** : TERMINÉ

---

## 1. Demande & Objectif Vérifiable

Permettre depuis la partie Finance de choisir n'importe quelle action et de générer en 1 clic **1 à 2 slides condensées au style « fait à la main fun »** via **Gemini 4 Neon** (synthèse structurée fidèle aux chiffres clAIr) et **Google Nano Banana 3** (rendu visuel 16:9 `2K`), avec historique sauvegardé par action, retouche/régénération par slide, visionneuse plein écran et exports PNG + PDF combiné.

### Critères de succès mesurables
- Sous-onglet **« Fiche Slides »** accessible sur toute action dans `FinanceModal` (+ raccourci dans l'en-tête du Dossier).
- Collecte automatique des données exactes clAIr (Dossier 5–10 ans, 31 scores Uncle Stock, IH Score, Piotroski, Altman Z, 13 valorisations intrinsèques + MoS, consensus, performance/risque, dividendes + Moat, News et Rapports trimestriels déjà en base) + option **Recherche web** (perspectives & catalyseurs récents).
- Synthèse structurée par `google/gemini-4-neon` (repli `google/gemini-4-hydrogen` → `google/gemini-3.5-flash-lite`) puis rendu séquentiel par `google/gemini-nano-banana-3` (`16:9`, `2K`, `thinking_level="HIGH"`, retry anti-`429`, repli `google/gemini-3-pro-image`).
- Choix **2 slides (défaut)** ou **1 slide ultra-condensée** et choix parmi **3 styles « fait à la main fun »** (*Sketchnote / Carnet fun* par défaut, *Comics / BD Pop*, *Tableau blanc feutres*).
- Progression temps réel SSE (`Synthèse → Slide 1 → Slide 2`), édition du brief d'une slide + régénération ciblée d'une seule slide (avec instruction libre optionnelle).
- Persistance PostgreSQL (`finance_stock_slide_decks`, cloisonnée `user_id`) + images `GeneratedImage` servies via `/api/images/{id}/file`, visionneuse plein écran, export PNG par slide et export PDF combiné (`1–2 pages`, `attachment` + `nosniff`).
- Zéro régression : suite `pytest` dédiée verte, aller-retour Alembic `0052` OK, `npx tsc --noEmit`, `npx eslint --max-warnings 0` et tests Node frontend verts.

---

## 2. Décisions Validées (One-Way Doors)

| Décision | Choix validé |
| --- | --- |
| Point d'entrée UI | Sous-onglet **« Fiche Slides »** (`slides`) dans la vue action (`fundamentals` de `finance-modal.tsx`, niveau Dossier/Moat/Experts/Rapports) + bouton raccourci dans l'en-tête du Dossier (`finance-dossier-panel.tsx`). Sélection d'action via la barre de recherche globale existante. |
| Pipeline & modèles | 2 étapes : **Étape 1** synthèse JSON structurée via `google/gemini-4-neon` (repli `google/gemini-4-hydrogen` → `google/gemini-3.5-flash-lite`) ; **Étape 2** rendu séquentiel via `google/gemini-nano-banana-3` (`16:9`, `2K`, `thinking_level="HIGH"`, repli `google/gemini-3-pro-image`). |
| Sources de données | Données exactes locales clAIr (Dossier + Scores + Valorisations + Moat/News/Rapports en base si présents) + **case à cocher optionnelle** de recherche web (SearXNG) pour perspectives & catalyseurs récents. |
| Découpage éditorial | Sélecteur **2 slides (défaut)** ou **1 slide ultra-condensée**. En 2 slides : **Slide 1** = Identité, Évolution 5 ans (mini-graphes dessinés) & Fondamentaux/Valorisation ; **Slide 2** = Scores (Uncle Stock `/100`, IH `/9`, Piotroski `/9`, Quality, Financial Health, Altman Z), Les + / Les −, Perspectives & Verdict. |
| Style visuel | **Sketchnote / Carnet fun** par défaut (papier crème, feutres fins, surligneurs pastel, post-its scotchés, flèches & doodles) + 2 variantes optionnelles (**Comics / BD Pop**, **Tableau blanc feutres**). |
| Workflow & édition | Génération directe en 1 clic avec SSE temps réel, puis consultation/édition du brief texte par slide + régénération d'une seule slide avec instruction libre optionnelle. |
| Persistance & exports | Table PostgreSQL `finance_stock_slide_decks` (migration `0052`, cloisonnée `user_id` + `CASCADE`), images persistées dans `GeneratedImage` + `upload_dir` (servies via `/api/images/{id}/file`), historique par action, lightbox plein écran, téléchargement PNG par slide et PDF combiné 1–2 pages (`Pillow`). |
| Architecture backend | Modules Sprout `backend/app/finance_slides.py` et router `backend/app/routers/finance_slides.py` monté sur `/api/finance/slides` dans `main.py` (zéro accrétion dans le monolithe `routers/finance.py`). |

---

## 3. Deltas de Spécification (`specs/04-finance-data-screener-dossier.md`)

### `ADDED` — Modèle de données & Endpoints `/api/finance/slides/*`
- **Table PostgreSQL `finance_stock_slide_decks`** (`0052`, `user_id` FK `users.id` `ON DELETE CASCADE`, index `(user_id, symbol, created_at)`):
  - Colonnes : `id`, `user_id`, `symbol`, `company_name`, `slide_count` (`1` ou `2`), `style_preset` (`sketchnote_fun` | `comics_pop` | `whiteboard_markers`), `include_web_search` (`bool`), `status` (`ready` | `partial` | `error`), `text_model`, `image_model`, `data_snapshot_json` (résumé des métriques sources injectées), `slides_json` (liste ordonnée : `slide_number`, `role`, `title`, `subtitle`, `brief_markdown`, `visual_prompt`, `image_id`, `model_used`, `status`, `error`), `created_at`, `updated_at`.
  - Chaque image générée est stockée en `GeneratedImage` (propriétaire `user_id`) et servie par `/api/images/{image_id}/file` (contrôle `user_id`, `nosniff`, `Cache-Control: no-store`).
- **Endpoints (`/api/finance/slides`, tous protégés par `require_current_user` et isolés par `user_id`)** :
  - `GET /api/finance/slides/presets` : retourne les 3 presets de style (`sketchnote_fun`, `comics_pop`, `whiteboard_markers`) et les options supportées (`slide_counts: [1, 2]`, `aspect_ratio: "16:9"`, `image_size: "2K"`).
  - `GET /api/finance/slides?symbol=...` : liste l'historique des fiches de l'utilisateur pour ce symbole (triées par `created_at DESC`, filtrable sans symbole pour vue globale éventuelle, borné à `limit <= 50`).
  - `GET /api/finance/slides/{deck_id}` : détail d'une fiche (`404` si inexistante ou autre `user_id`).
  - `POST /api/finance/slides/generate-stream` : flux SSE (`text/event-stream`) exécutant :
    1. `stage: "collecting"` (chargement Dossier clAIr + Moat/News/Rapports utilisateur en base + recherche web SearXNG optionnelle si `include_web_search=true`, bornée en timeout et sans SSRF) ;
    2. `stage: "synthesizing"` (appel `google/gemini-4-neon` produisant un JSON validé de 1 ou 2 slides avec garde-fous anti-hallucination sur les chiffres fournis) ;
    3. `stage: "rendering"` (rendu séquentiel slide 1 puis slide 2 via `google/gemini-nano-banana-3` `16:9` `2K` `thinking_level="HIGH"`, délai `2.0 s` entre slides, retry exponentiel anti-`429`, repli `google/gemini-3-pro-image`) ;
    4. `stage: "done"` retournant le deck persisté complet (`status: "ready"` ou `"partial"` si 1 slide sur 2 a échoué).
  - `POST /api/finance/slides/{deck_id}/slides/{slide_number}/regenerate` : met à jour le `brief_markdown` (si fourni) et/ou applique une `instruction` libre optionnelle (≤ 600 car.), recompile le `visual_prompt` et régénère uniquement la slide ciblée via Nano Banana 3, en remplaçant l'image associée (et en nettoyant l'ancienne `GeneratedImage` orpheline après `commit`).
  - `GET /api/finance/slides/{deck_id}/pdf` : génère et renvoie le PDF combiné 16:9 (1 ou 2 pages via `Pillow`) avec `Content-Disposition: attachment; filename="fiche-<symbol>-<date>.pdf"` et `X-Content-Type-Options: nosniff` (`400` si aucune image prête, `404` BOLA).
  - `DELETE /api/finance/slides/{deck_id}` : supprime le deck et les `GeneratedImage` + fichiers disque associés de l'utilisateur (`404` BOLA).

### `ADDED` — Règles métier & Garde-fous
- **Validation stricte** : `slide_count ∈ {1, 2}`, `style_preset ∈ {"sketchnote_fun", "comics_pop", "whiteboard_markers"}`, `symbol` non vide et normalisé (`422` sinon).
- **Fidélité des chiffres** : le prompt système de `google/gemini-4-neon` interdit d'inventer des métriques absentes du dossier ; toute donnée manquante est omise ou marquée « N/D ».
- **Mode démo / hors clé** : en `DEMO_MODE` ou sans accès Vertex/image, repli explicite et propre (carte de secours Pillow en `DEMO_MODE`, ou erreur catégorisée claire hors démo — jamais de crash silencieux).
- **Quotas & sécurité** : chaque slide rendue respecte l'isolation `user_id`, la limite `MAX_GENERATED_IMAGES` par utilisateur, et les timeouts explicites (`90 s` synthèse Neon, `120 s` par image Nano Banana 3, `12 s` recherche web SearXNG).
- **Module Finance désactivé** : respecte la règle `disabled_modules` existante (`finance` masqué si désactivé).

### `ADDED` — Critères d'acceptation vérifiables
- [ ] Un utilisateur ne peut ni lire, ni régénérer, ni exporter en PDF, ni supprimer le deck slides d'un autre utilisateur (`404`).
- [ ] `POST /api/finance/slides/generate-stream` rejette (`422`) tout `slide_count` hors `{1, 2}` ou `style_preset` inconnu.
- [ ] En mode `2 slides`, le pipeline produit 2 slides ordonnées (`slide_number` 1 et 2), utilise `google/gemini-4-neon` pour la synthèse et `google/gemini-nano-banana-3` (`aspect_ratio="16:9"`, `image_size="2K"`, `thinking_level="HIGH"`) pour le rendu, avec repli `google/gemini-3-pro-image` sur erreur récupérable.
- [ ] Si la slide 2 échoue après retries, la slide 1 reste sauvegardée (`status="partial"`) et peut être complétée/régénérée via `POST .../slides/2/regenerate` sans repayer la slide 1.
- [ ] `GET /api/finance/slides/{deck_id}/pdf` renvoie un PDF valide (`%PDF-`) de 1 ou 2 pages avec `Content-Disposition: attachment` et `X-Content-Type-Options: nosniff`.
- [ ] `DELETE /api/finance/slides/{deck_id}` supprime le deck et purge les `GeneratedImage` / fichiers disque rattachés.
- [ ] Le sous-onglet « Fiche Slides » dans `FinanceModal` et le raccourci dans `FinanceDossierPanel` permettent de générer, suivre la progression SSE, visualiser en plein écran, éditer le brief, régénérer 1 slide et exporter PNG/PDF.

---

## 4. Découpage & Suivi des Tranches

- [x] **T1 — Modèle `FinanceStockSlideDeck` & Migration Alembic `0052`**
  `[One-Way] · [Runtime] · [~120 lines / 3 files] · [Seams checked: Yes]`
- [x] **T2 — Moteur Sprout `backend/app/finance_slides.py` (Données + Neon + Nano Banana 3 + PDF)**
  `[Two-Way] · [Runtime] · [~450 lines / 2 files] · [Seams checked: Yes]`
- [x] **T3 — Router Sprout `/api/finance/slides/*` & Enregistrement `main.py`**
  `[Two-Way] · [Runtime] · [~320 lines / 3 files] · [Seams checked: Yes]`
- [x] **T4 — Interface Frontend « Fiche Slides » + Câblage `FinanceModal` & `FinanceDossierPanel`**
  `[Two-Way] · [Runtime] · [~480 lines / 6 files] · [Seams checked: Yes]`
- [x] **T5 — Synchronisation Specs & Handoff**
  `[Two-Way] · [Static] · [~40 lines / 2 files] · [Seams checked: N/A]`

---

## 5. Journal de Preuves

- **T1 + T2 + T3 (Backend)** : `backend/app/models.py`, `backend/migrations/versions/0052_add_finance_stock_slide_decks.py`, `backend/app/finance_slides.py`, `backend/app/routers/finance_slides.py`, `backend/app/main.py`, `backend/tests/test_finance_slides.py`, `backend/tests/test_finance_slides_api.py`.
  - `cd backend && PYTHONPATH=. .venv/bin/pytest -q tests/test_finance_slides.py tests/test_finance_slides_api.py` → **`10 passed`** (validation 422, collecte multi-sources, synthèse Gemini 4 Neon + repli Hydrogen, rendu NB3 `16:9`/`2K`/`HIGH` + repli `gemini-3-pro-image`, SSE complet, résilience partielle + réparation slide 2, édition brief + régénération + purge image orpheline, export PDF `%PDF-` + `attachment` + `nosniff`, BOLA `404`, cleanup suppression disque + BDD, aller-retour migration `0052`).
  - `cd backend && .venv/bin/python -m py_compile ...` → `PY_COMPILE_OK`.
- **T4 (Frontend)** : `frontend/lib/finance-slides-api.ts`, `frontend/components/finance-slides-panel.tsx`, `frontend/components/finance-slides-panel.module.css`, `frontend/components/finance-modal.tsx`, `frontend/components/finance-dossier-panel.tsx`, `frontend/tests/finance-slides.test.mjs`.
  - `cd frontend && npx eslint --max-warnings 0 lib/finance-slides-api.ts components/finance-slides-panel.tsx && npx tsc --noEmit` → **`0 erreur / 0 warning`**.
  - `cd frontend && node --test tests/finance-slides.test.mjs tests/finance-peers.test.mjs tests/finance-global-ticker-search.test.mjs` → **`9/9 pass`**.
- **T5 (Specs & Handoff)** : fusion des deltas dans `specs/04-finance-data-screener-dossier.md` et mise à jour de `HANDOFF.md`.

---

## 6. Prochaine Tranche

Aucune — plan **TERMINÉ**.
