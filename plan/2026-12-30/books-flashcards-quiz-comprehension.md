# Plan & Deltas — Fiches de Lecture : PDF/DOC (livres entiers & fiches), Auteur/Style/Histoire & Flashcards/Quiz 10/20/30

- **Créé le** : 2026-12-30
- **Statut** : TERMINÉ
- **Spec cible** : `specs/07-learning-studios.md` (section Studio Fiches de Lecture `books`)

---

## 1. Demande & Objectif Vérifiable

Faire évoluer le Studio **Fiches de Lecture** sur trois axes complémentaires (zéro migration DB, 100 % rétro-compatible, isolation `user_id` `404` BOLA, mode hors-ligne intact) :
1. **Recherche & extraction PDF / DOC (livres entiers & fiches toutes faites)** :
   - Chercher activement via SearXNG les **PDF et DOC/DOCX publics** : **livres entiers / textes intégraux** (ex. *Pierre et Jean* en PDF, *Ebooks libres et gratuits*, *Wikisource*, *Gallica*, *Gutenberg*) ET **fiches de lecture / dossiers pédagogiques déjà faits** (académies, sites littéraires, PDF/DOCX).
   - Télécharger (anti-SSRF strict `safe_stream_get`, borné `8 MiB`, timeout `12 s`) et **extraire localement le texte** (`pypdf` / `pypdfium2`, `python-docx` avec garde ZIP-bomb, extraction `.doc` texte) au lieu d'ignorer tout ce qui n'est pas HTML, y compris lors d'un ajout manuel d'URL PDF/DOCX.
   - Si un PDF de livre entier dépasse 60 pages, échantillonner intelligemment **début + sections intermédiaires + fin** pour couvrir l'ensemble de l'œuvre dans le budget de contexte (`18 000` car./document, `48 000` car. total).
2. **Enrichir la fiche elle-même** (génération initiale + `Mettre à jour (SearXNG)` + export `.md`) avec :
   - **L'auteur** (`author_profile`) : biographie utile, époque/parcours, place littéraire/engagements, **lien direct avec ce livre** et autres œuvres majeures.
   - **Les faits historiques permettant de comprendre le livre** (`historical_facts`) : 4 à 8 repères datés (événement, explication et **lien concret avec le livre**).
   - **Le style d'écriture** (`style_overview` + `stylistic_devices`) : ton, registres, narration, rythme et procédés stylistiques.
3. **Faire évoluer Flashcards & Quiz** pour tester la **lecture et la compréhension du livre** :
   - **Générer 10, 20 ou 30 flashcards toutes différentes**, ciblées sur un **thème / aspect précis du livre** : *Tout le livre*, *Lecture & compréhension*, *Personnages*, *Lieux clés*, *Intrigues & structure*, *Intérêt, intention & morale*, *Style & écriture*, *L'auteur*, *Faits historiques*, *Citations clés*, *Études de français*, *Critiques & réception*.
   - **Générer un Quiz de 10, 20 ou 30 questions toutes différentes**, avec choix du **thème** et du **mode** (*Complet Lecture + Compréhension*, *Contrôle de lecture*, *Compréhension & Analyse*), plus **pont 1-clic** erreurs quiz → flashcards SM-2.

---

## 2. Deltas de Spécification (`specs/07-learning-studios.md` — Studio Fiches de Lecture)

### ADDED
- **Recherche & extraction locale PDF / DOCX / DOC + Filtrage anti-hors-sujet (`book_research.py` + `book_document_extract.py` Sprout)** :
  - **Filtrage strict de pertinence (`is_source_relevant_to_book`)** : toute source SearXNG (web, PDF, DOC, vidéo) est vérifiée par normalisation accents/casse sur `titre + URL + extrait` contre le titre exact/tokens significatifs du livre et le nom de l'auteur (ex. *« Pierre et Jean »* / *Maupassant*), et les domaines purement techniques/support (`learn.microsoft.com`, `support.microsoft.com`, `stackoverflow.com`, `support.google.com`, `support.apple.com`, `docs.aws.amazon.com`, etc.) sont exclus afin d'éliminer les résultats hors-sujet (ex. *Azure*, *Microsoft Q&A* qui matchent uniquement le mot « chapitres »). Les sources ajoutées manuellement par l'utilisateur ne sont jamais filtrées.
  - `build_book_search_queries` ajoute 2 requêtes SearXNG ciblées :
    1. Fiches de lecture / dossiers pédagogiques existants en PDF/DOC (`"{title}" {author} ("fiche de lecture" OR "dossier pédagogique" OR "résumé détaillé") (filetype:pdf OR filetype:docx OR filetype:doc OR pdf)`).
    2. Texte intégral / livre entier PDF public (`"{title}" {author} ("texte intégral" OR "livre entier" OR "ebook" OR "ebooksgratuits" OR "wikisource") (filetype:pdf OR pdf)`).
  - Scoring de priorité enrichi pour les URLs `.pdf` / `.docx` / `.doc` et les bibliothèques/académies publiques (`ebooksgratuits.com`, `beq.ebooksgratuits.com`, `gallica.bnf.fr`, `wikisource.org`, `gutenberg.org`, `ac-*.fr`, `eduscol.education.fr`).
  - `_fetch_single_page_text` (via le module Sprout `book_document_extract.py`) télécharge et extrait localement (`0` crédit payant, anti-SSRF strict `allow_private=False`, max `8 MiB`, timeout `12 s`) les **PDF** (`pypdf` + repli `pypdfium2`, échantillonnage multi-zones si > 60 pages pour couvrir début/milieu/fin d'un livre entier), **DOCX** (`python-docx` avec garde anti-ZIP-bomb) et **DOC** (extraction texte bornée), jusqu'à `18 000` caractères par document (`MAX_RESEARCH_CHARS = 48_000`, `MAX_FETCH_PAGES = 6`).
  - Chaque source documentaire porte un marqueur `document_kind: "full_book_pdf" | "study_sheet_pdf" | "doc"` (badge visible dans l'onglet *Sources* : `PDF · Livre entier`, `PDF · Fiche`, `DOCX/DOC`), et l'ajout manuel d'URL (`POST /api/books/{id}/sources/manual`) supporte directement les URLs PDF/DOCX.
- **Nouveaux blocs structurés dans la fiche (`french_studies_json`, zéro migration DB)** :
  - `author_profile` : `{ bio_summary, dates_and_background, literary_position, link_to_book, other_key_works: string[] }`.
  - `historical_facts` : liste de `4` à `8` repères `{ date_or_period, event, explanation, link_to_book }` expliquant les faits historiques/sociaux/politiques qui éclairent concrètement le livre.
  - `style_overview` : synthèse de l'écriture (ton, registres, point de vue narratif, rythme) complétant `stylistic_devices`.
  - Générés lors de `POST /api/books/generate`, `POST /api/books/{id}/generate-from-sources` et actualisables sur une fiche existante via `POST /api/books/{id}/refresh-web` ; affichés dans l'onglet **Auteur, Histoire & Français** (`BookFrenchStudiesTab`) et inclus dans l'**export `.md`**.
  - Rétro-compatibilité : les fiches existantes sans ces champs continuent de se charger proprement.
- **Génération thématique & calibrée de Flashcards et Quiz (`10 / 20 / 30`, toutes différentes)** :
  - `POST /api/books/{sheet_id}/regenerate-revision` accepte les champs optionnels rétro-compatibles :
    - `count: Literal[10, 20, 30] = 10`
    - `theme: Literal["all", "lecture_comprehension", "personnages", "lieux", "intrigue", "interet", "style", "auteur", "contexte_historique", "citations", "etudes_francais", "critiques"] = "all"`
    - `quiz_mode: Literal["mixte", "controle_lecture", "comprehension"] = "mixte"`
  - **Ancrage riche sur toute la fiche** (`backend/app/book_revision.py` Sprout) : compile `summary` (pages/chapitres), `characters`, `places`, `plots`, `critiques`, `purpose_and_takeaways`, `french_studies` (dont `author_profile`, `historical_facts`, `style_overview`, `stylistic_devices`) et `personal_notes` en priorisant le `theme` choisi.
  - **Garantie « toutes différentes » (zéro doublon)** : exclusions complètes transmises au LLM + déduplication déterministe Python (exacte + similarité lexicale Jaccard ≥ `0.78`) + génération par lots (`10–15` par lot + jusqu'à 1 passe de complément bornée) pour livrer réellement `10`, `20` ou `30` éléments uniques.
  - **Qualité pédagogique (`pedagogie`)** : flashcards 100 % autosuffisantes (nomment le livre et le contexte), indice utile, catégorie alignée ; quiz `controle_lecture` vs `comprehension` vs `mixte` avec 4 distracteurs diagnostiques plausibles, `hint`, `explanation` détaillée et `focus_mode`.
  - **Mode Démo déterministe** : produit exactement `count` (`10`, `20` ou `30`) flashcards ou questions de quiz **toutes distinctes** et alignées sur `theme` et `quiz_mode`, même sur plusieurs appels successifs.
  - **UI Flashcards enrichie** (`book-sheets-flashcards-tab.tsx`) : sélecteur `10 / 20 / 30` + 12 thèmes, retour `+N nouvelles cartes`, mode *Réviser* (raccourcis clavier `Espace` / `1–4`) ↔ mode *Liste & Gestion* (recherche, édition inline via `PATCH /flashcards/{id}`, suppression).
  - **UI Quiz Lecture & Compréhension enrichie** (`book-sheets-quiz-tab.tsx`) : sélecteur `10 / 20 / 30` + mode (`Complet` / `Contrôle de lecture` / `Compréhension`) + 12 thèmes, badge d'axe, barre de progression, **pont 1-clic Quiz → Flashcards SM-2** (actif hors-ligne).
  - **Mode Hors-Ligne & BOLA** : `503 OFFLINE_MODE` sur les routes IA/SearXNG, `404` BOLA entre utilisateurs, 100 % des lectures/SM-2/éditions/quiz/pont erreurs actifs hors-ligne.

### MODIFIED
- **Plafonds de normalisation (`book_generator.py`)** : `normalize_quiz_items(raw, *, max_items=30)` et `normalize_flashcards_items(raw, *, max_items=30)` (au lieu de `15` / `24`), et `_normalize_french_studies` intègre `author_profile`, `historical_facts` et `style_overview`.
- **Libellés d'onglets (`book-sheets-modal.tsx`)** : `Études de Français` → **`Auteur, Histoire & Français`**, `Révision (N · M)` → **`Flashcards & Quiz (N · M)`** (IDs internes inchangés).
- **Catégories de flashcards (`books-helpers.ts`)** : ajout de `lecture_comprehension`, `interet`, `style`, `auteur`, `contexte_historique`.

### REMOVED
- Aucune suppression de contrat ni de fonctionnalité existante.

---

## 3. Décisions Validées (One-Way Doors)

- **Zéro migration DB** : ajouts additifs dans `french_studies_json` et `sources_json` ; réutilisation de `book_flashcards` et `quiz_json`.
- **Two-Way Door** : modules Sprout dédiés (`book_document_extract.py`, `book_revision.py`) + extension rétro-compatible de `POST /api/books/{sheet_id}/regenerate-revision`.

---

## 4. Découpage & Suivi des Tranches

- [x] **T1 — Backend Recherche & extraction PDF/DOC + filtre anti-hors-sujet (`book_document_extract.py` + `book_research.py` + `book_sources_dossier.py`) + tests pytest**
  `[Two-Way] · [Runtime] · [~320 lines / 4 files] · [Seams checked: Yes]`
  - Créer `backend/app/book_document_extract.py` : détection PDF/DOCX/DOC (MIME, extension, magic bytes), extraction locale `pypdf`/`pypdfium2` (avec échantillonnage début/milieu/fin pour livres entiers > 60 pages), `python-docx` (garde ZIP-bomb), `.doc` texte borné, classification `full_book_pdf | study_sheet_pdf | doc`.
  - Enrichir `backend/app/book_research.py` (`is_source_relevant_to_book` + domaines tech/support exclus dans `_JUNK_DOMAINS`, `build_book_search_queries` +2 requêtes PDF/DOC, `_source_priority_score` bonus PDF/DOC/bibliothèques/académies, `_fetch_single_page_text` support PDF/DOCX/DOC `8 MiB`, `MAX_FETCH_PAGES = 6`, `MAX_RESEARCH_CHARS = 48_000`).
  - Propager `document_kind` et le filtrage de pertinence (hors sources manuelles) dans `backend/app/book_sources_dossier.py`.
  - Ajouter `backend/tests/test_book_document_extract.py` (filtre anti-hors-sujet rejetant `learn.microsoft.com` Azure / Microsoft Q&A sur *Pierre et Jean*, requêtes PDF/DOC, scoring, extraction PDF/DOCX réels en mémoire, échantillonnage livre long, rejet fichier corrompu/trop gros, compatibilité `test_book_generator.py`).

- [x] **T2 — Backend Auteur/Style/Faits historiques + Sprout `book_revision.py` (Flashcards & Quiz 10/20/30 thématiques anti-doublon) + tests pytest**
  `[Two-Way] · [Runtime] · [~420 lines / 4 files] · [Seams checked: Yes]`
  - Enrichir `backend/app/book_generator.py` (`_normalize_french_studies`, `build_demo_book_sheet`, prompts `generate_book_sheet_content` & `refresh_book_web_analysis`, plafonds `max_items=30`).
  - Créer `backend/app/book_revision.py` (12 thèmes, 3 modes quiz, contexte riche par thème, déduplication exacte + Jaccard, génération par lots 10/20/30, démo déterministe non-répétitive).
  - Étendre `RegenerateRevisionRequest` et `regenerate_revision_route` dans `backend/app/routers/books.py`.
  - Ajouter `backend/tests/test_book_revision.py` (10/20/30 cartes/quiz uniques, 12 thèmes, 3 modes, anti-doublon inter-appels, champs fiche, BOLA `404`, hors-ligne `503`).

- [x] **T3 — Frontend : Badge Sources PDF/DOC + Fiche Auteur/Histoire/Style + Flashcards & Quiz 10/20/30 thématiques (édition, liste, pont erreurs → SM-2) + tests Node**
  `[Two-Way] · [Runtime] · [~480 lines / 6 files] · [Seams checked: Yes]`
  - Mettre à jour `frontend/lib/books-api.ts` et `frontend/lib/books-helpers.ts`.
  - Enrichir `frontend/components/book-sheets-content-tabs.tsx` (Auteur, Faits historiques, Style) et `frontend/components/book-sheets-sources-tab.tsx` (badge `PDF · Livre entier` / `PDF · Fiche` / `DOCX`).
  - Enrichir `frontend/components/book-sheets-flashcards-tab.tsx`, `frontend/components/book-sheets-quiz-tab.tsx` et `frontend/components/book-sheets-modal.tsx`.
  - Étendre `frontend/tests/books-helpers.test.mjs` et exécuter `tsc --noEmit`, `eslint --max-warnings 0`, `node --test`.

- [x] **T4 — Vérification adversariale, fusion `specs/07-learning-studios.md` & mise à jour `HANDOFF.md`**
  `[Two-Way] · [Static] · [~40 lines / 2 files] · [Seams checked: N/A]`

---

## 5. Journal de Preuves

- **T1 + T2 (Backend)** : `cd backend && .venv/bin/python -m pytest tests/test_book_revision.py tests/test_book_document_extract.py tests/test_book_generator.py tests/test_books_api.py tests/test_book_purpose_and_refresh.py -q` → `16 passed in 13.44s`.
- **T3 (Frontend)** : `cd frontend && npm run typecheck && npx eslint --max-warnings 0 lib/books-api.ts lib/books-helpers.ts components/book-sheets-sources-tab.tsx components/book-sheets-content-tabs.tsx components/book-sheets-flashcards-tab.tsx components/book-sheets-quiz-tab.tsx components/book-sheets-modal.tsx && node --test tests/books-*.test.mjs` → `tsc --noEmit` 0 erreur, `eslint --max-warnings 0` 0 erreur/0 warning, `4/4 pass`.
- **T4 (Specs & Handoff)** : fusion dans `specs/07-learning-studios.md` et mise à jour `HANDOFF.md`.

---

## 6. Prochaine Tranche

Aucune — plan terminé.
