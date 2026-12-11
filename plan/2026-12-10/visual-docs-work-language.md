# Plan — Documents Illustrés : Langue de Travail sur le Document

- **Créé le** : 2026-12-10
- **Statut** : TERMINÉ

---

## 1. Demande & Objectif Vérifiable

**Demande utilisateur** :
> « dans le composant documents illustrés, rajouté la langue dans laquelle on veut bosser sur le doc: ex je upload un doc anglais mais je veux le comprendre en français »

**Objectifs vérifiables** :
1. Chaque `VisualDocument` dispose d'une **langue de travail** (`work_language`, défaut `"fr"` — Français) choisie lors de l'ingestion dans le composant **Documents Illustrés** (`VisualDocModal`) et modifiable à tout moment après coup depuis la vue détail (sans ré-ingérer le PDF).
2. Quelle que soit la langue d'origine du document importé (ex. livret de règles, article scientifique ou manuel en anglais), la langue de travail pilote automatiquement :
   - **L'enrichissement Vision IA** des schémas à l'ingestion (`_enrich_figure_with_vision`) ;
   - **La synthèse IA** des documents complémentaires, FAQ, forums et vidéos YouTube rattachés (`summarize_extracted_link`) ;
   - **Les réponses IA** dans le tchat et en mode Vocal / Jarvis (`build_category_prompt_supplement` + `build_visual_docs_context`), en traduisant les explications et concepts dans la langue de travail tout en conservant entre guillemets/parenthèses les termes exacts originaux du document (noms de cartes, mots-clés, clauses, libellés de figures) ainsi que les citations `[p. X]` et schémas WebP.
3. L'utilisateur peut aussi choisir le mode `auto` (« Langue du document / de la question ») s'il ne souhaite imposer aucune traduction.

---

## 2. Deltas de Spécification (`specs/08-creative-studios-media.md`)

> Relire ce fichier depuis le disque après validation/édition utilisateur avant d'écrire les tests et le code, puis fusionner dans [specs/08-creative-studios-media.md](file:///home/chabert/Projets/tchataiperso/specs/08-creative-studios-media.md) une fois toutes les tranches vérifiées.

### `ADDED` — Colonne `work_language` sur `visual_documents` (PostgreSQL + SQLite)
- Ajout de la colonne `work_language VARCHAR(16) NOT NULL DEFAULT 'fr'` sur la table `visual_documents` (migration Alembic `0047_add_visual_doc_work_language.py` révisant `0046_add_conversation_pinned` + garde-fou idempotent dans `db_bootstrap.py`).
- Langues supportées (`VISUAL_DOC_LANGUAGES`, liste fermée validée serveur) :
  - `fr` — Français (défaut)
  - `en` — Anglais (`English`)
  - `es` — Espagnol (`Español`)
  - `de` — Allemand (`Deutsch`)
  - `it` — Italien (`Italiano`)
  - `pt` — Portugais (`Português`)
  - `nl` — Néerlandais (`Nederlands`)
  - `ja` — Japonais (`日本語`)
  - `zh` — Chinois (`中文`)
  - `ar` — Arabe (`العربية`)
  - `auto` — Automatique (langue du document ou de la question, sans contrainte de traduction)

### `MODIFIED` — API & Sérialisation `/api/visual-docs*`
- `POST /api/visual-docs` :
  - Accepte le champ form `work_language: str = Form("fr")`.
  - Si une valeur non vide n'appartient pas à `VISUAL_DOC_LANGUAGES`, rejette en `422`.
  - Transmet `work_language` à `ingest_visual_document(...)`, `extract_and_summarize_supplementary_file(...)` et `extract_and_summarize_visual_doc_link(...)`.
- `PATCH /api/visual-docs/{doc_id}` (`UpdateVisualDocumentRequest`) :
  - Accepte `work_language: str | None = Field(default=None, max_length=16)`.
  - Valide contre `VISUAL_DOC_LANGUAGES` (`422` si inconnue) et met à jour `item.work_language` en base.
- Routes d'ajout/rafraîchissement de liens et fichiers complémentaires (`/api/visual-docs/{doc_id}/links*`, `/supplementary-files`) :
  - Utilisent `item.work_language` pour la synthèse IA des nouvelles ressources ajoutées.
- `visual_doc_json(...)` :
  - Retourne `work_language` (ex. `"fr"`) et `work_language_label` (ex. `"Français"`).
- `GET /api/visual-docs/languages` (optionnel) ou exposition via constante synchronisée `VISUAL_DOC_LANGUAGES` (comme `VISUAL_DOC_CATEGORIES`).

### `MODIFIED` — Injection de Contexte IA (Tchat, Jarvis, Vision, Synthèses)
- `routers/messages.py` inclut `"work_language": getattr(vdoc, "work_language", "fr") or "fr"` dans `visual_docs_payload` (et `jarvis.py` le reçoit déjà via `visual_doc_json`).
- `build_category_prompt_supplement(docs)` (`visual_doc_profiles.py`) :
  - Pour tout document dont `work_language != "auto"`, ajoute un bloc explicite **Langue de travail imposée** indiquant à l'IA de :
    1. Rédiger toutes les réponses, explications, analyses et raisonnements déductifs dans la langue de travail choisie (ex. **Français**), même si le document source est rédigé dans une autre langue (ex. anglais).
    2. Traduire les concepts et passages pertinents, tout en conservant entre guillemets ou parenthèses les termes originaux exacts du document (noms de cartes, mots-clés, titres de sections, clauses) pour permettre à l'utilisateur de se repérer immédiatement sur le livret original.
    3. Conserver intactes les citations `[p. X]` et les balises d'images WebP `![...](/api/docs/...)`.
  - Si plusieurs documents attachés ont des langues de travail différentes, précise la langue associée à chaque document.
- `build_visual_docs_context(docs, ...)` (`visual_documents.py`) :
  - Affiche `Langue de travail : <label>` dans l'en-tête du bloc de référence du document (lorsque `work_language != "auto"`).
- `_enrich_figure_with_vision(...)` (`visual_documents.py`) et `summarize_extracted_link(...)` (`visual_doc_links.py`) :
  - Adaptent leur prompt système/utilisateur pour produire la description anatomique ou la synthèse dans la langue de travail choisie (ou dans la langue du document si `auto`), tout en préservant les libellés visibles originaux.

### `ADDED` — Interface Utilisateur (`VisualDocModal` & `VisualDocGallery`)
- **Formulaire d'ingestion (`VisualDocModal`, onglet `ingest`)** :
  - Sélecteur **Langue de travail** (`<select>`, défaut `🇫🇷 Français`) avec texte d'aide court (*« Ex. importez un document en anglais et choisissez Français : schémas, synthèses et réponses IA seront en français (termes originaux conservés). »*).
- **Vue détail (`VisualDocModal`, barre de métadonnées)** :
  - Sélecteur inline de langue de travail juste à côté du sélecteur de catégorie (`categorySelectInline`), persistant immédiatement via `PATCH /api/visual-docs/{id}`.
- **Galerie (`VisualDocGallery`)** :
  - Badge discret affichant la langue de travail (ex. `🇫🇷 Français`, ou `🌐 Auto`) dans les métadonnées de la carte et pris en compte par la recherche locale.

### Critères d'Acceptation Vérifiables
- [ ] `POST /api/visual-docs` avec `work_language="fr"` (défaut) ou `"en"` persiste `work_language` en base et le retourne dans `visual_doc_json` (`work_language`, `work_language_label`) ; une langue invalide renvoie `422`.
- [ ] `PATCH /api/visual-docs/{id}` avec `{"work_language": "en"}` met à jour la langue de travail ; une valeur inconnue renvoie `422`.
- [ ] Lorsque `work_language="fr"` est configuré sur un document attaché à une conversation, le prompt système injecté dans `stream_chat` contient la consigne explicite de travailler en **Français** tout en préservant les termes originaux du document et les citations `[p. X]`.
- [ ] Lorsque `work_language="auto"`, aucune langue cible forcée n'est imposée dans le prompt système.
- [ ] `_enrich_figure_with_vision` et `summarize_extracted_link` reçoivent et appliquent `work_language`.
- [ ] Le formulaire d'ingestion et la vue détail de `VisualDocModal` permettent de choisir et modifier `work_language`, et la galerie affiche le badge de langue.

---

## 3. Décisions à Valider (One-Way Door)

- **Ajout de colonne SQL (`visual_documents.work_language`)** :
  - `VARCHAR(16) NOT NULL DEFAULT 'fr'` — rétrocompatible (tous les documents existants héritent de `'fr'`), migration Alembic `0047` + fallback `db_bootstrap.py`.
- **Langue par défaut** : `"fr"` (Français), avec possibilité de basculer vers `"en"`, `"es"`, `"de"`, `"it"`, `"pt"`, `"nl"`, `"ja"`, `"zh"`, `"ar"` ou `"auto"`.

---

## 4. Découpage & Suivi des Tranches

- [x] **T1 — Schéma BDD, profils de langues & API Backend (`visual_documents`, `visual_doc_profiles`, `visual_doc_links`, `routers/visual_docs`, `routers/messages`)**
  `[One-Way] · [Runtime] · [~220 lines / 6 files + migration] · [Seams checked: Yes]`
  - Migration Alembic `0047_add_visual_doc_work_language.py` + `db_bootstrap.py` + `models.py` (`VisualDocument.work_language`).
  - `visual_doc_profiles.py` : `VISUAL_DOC_LANGUAGES`, `normalize_visual_doc_language`, `get_visual_doc_language_spec`, consigne langue de travail dans `build_category_prompt_supplement`.
  - `schemas.py` + `serializers.py` + `routers/visual_docs.py` + `routers/messages.py`.
  - `visual_documents.py` (`_enrich_figure_with_vision`, `ingest_visual_document`, `build_visual_docs_context`) + `visual_doc_links.py` (`summarize_extracted_link` et ses appelants).
  - `backend/tests/test_visual_documents.py` : mise à jour de la couture `fake_summarize_link` + nouveaux tests complets (ingestion, PATCH, 422, contexte LLM `fr`/`en`/`auto`, propagation Vision & liens).

- [x] **T2 — Frontend : sélecteur de langue à l'ingestion, édition inline en détail & badge en galerie**
  `[Two-Way] · [Runtime] · [~160 lines / 5 files] · [Seams checked: Yes]`
  - `frontend/lib/api.ts` : constante `VISUAL_DOC_LANGUAGES`, type `VisualDocLanguageId`, champs `work_language` / `work_language_label` sur `VisualDocSummary`, paramètre `workLanguage` sur `ingestVisualDoc`, champ `work_language` sur `updateVisualDoc`.
  - `frontend/components/visual-doc-modal.tsx` + `frontend/components/visual-doc-modal.module.css` : sélecteur dans le formulaire d'ingestion + sélecteur inline dans l'en-tête détail.
  - `frontend/components/visual-doc-gallery.tsx` : badge langue de travail sur les cartes + filtre de recherche.
  - Vérification `npx tsc --noEmit`, `npx eslint` et tests frontend.

---

## 5. Journal de Preuves

- **T1 (Backend & Migration)** :
  - Fichiers : `backend/migrations/versions/0047_add_visual_doc_work_language.py`, `backend/app/db_bootstrap.py`, `backend/app/models.py`, `backend/app/visual_doc_profiles.py`, `backend/app/schemas.py`, `backend/app/serializers.py`, `backend/app/visual_documents.py`, `backend/app/visual_doc_links.py`, `backend/app/routers/visual_docs.py`, `backend/app/routers/messages.py`, `backend/tests/test_visual_documents.py`.
  - Commandes :
    - `cd backend && PYTHONPATH=. .venv/bin/alembic heads` → `0047_add_visual_doc_work_language (head)`.
    - `cd backend && PYTHONPATH=. .venv/bin/pytest -q tests/test_visual_documents.py` → **`16 passed`**.
- **T2 (Frontend)** :
  - Fichiers : `frontend/lib/api.ts`, `frontend/components/visual-doc-modal.tsx`, `frontend/components/visual-doc-modal.module.css`, `frontend/components/visual-doc-gallery.tsx`.
  - Commandes :
    - `cd frontend && npx tsc --noEmit` → **0 erreur**.
    - `cd frontend && npx eslint components/visual-doc-modal.tsx components/visual-doc-gallery.tsx lib/api.ts` → **0 erreur** (1 warning préexistant ligne 210 hors diff).
    - `cd frontend && node --test tests/visual-doc-markdown.test.mjs` → **`4/4 pass`**.

---

## 6. Prochaine Tranche

Aucune — plan **TERMINÉ** et deltas fusionnés dans [specs/08-creative-studios-media.md](file:///home/chabert/Projets/tchataiperso/specs/08-creative-studios-media.md).
