# Plan & Spécifications — Studio Création Littéraire (`writing`)

- **Créé le** : 2026-12-22
- **Statut** : TERMINÉ (toutes les tranches T1a–T5 implémentées, testées et fusionnées dans `specs/`)
- **Domaine specs** : `specs/08-creative-studios-media.md` · `specs/00-architecture.md` · `GLOSSARY.md`

---

## 1. Demande & Objectif Vérifiable

Créer un **Studio Création Littéraire** natif, autonome (`/studio/writing`, module `writing`) et ultra-ergonomique dans **clAIr**, combinant :
1. **Un vrai traitement de texte WYSIWYG (TipTap / ProseMirror)** avec organisation par **Ouvrage multi-chapitres** (plan de chapitres écrit 1 par 1 + fiches Univers) ou texte court, **100 % fonctionnel hors-ligne** pour l'écriture, l'édition, la sauvegarde locale et les exports.
2. **Double sauvegarde locale sur disque dur** : persistance PostgreSQL (cloisonnée par `user_id`) + coffre disque hôte atomique (`./data/writing_vault/<safe_user_id>/` avec fichiers lisibles `.md`/`.html`/`.json` et snapshots de versions) + synchronisation optionnelle vers un dossier PC choisi dans le navigateur (File System Access API) + exports `.docx`, `.pdf` (mise en page littéraire), `.md`, `.txt`.
3. **Aide Lexicale & d'Inspiration (« Trouver le mot juste »)** (`google/gemini-helium`) : synonymes par registre/nuance sur un mot sélectionné ou saisi, et **champs lexicaux thématiques** (ex. vocabulaire lié à l'océan : noms, verbes, adjectifs, sensations, images) avec insertion directe au curseur et épinglage dans l'ouvrage pour relecture hors-ligne.
4. **Mode 1 — Mode Écriture & Relecture IA** : relecture non intrusive à la demande (chapitre entier ou passage surligné), angles ciblables (*Bilan global, Rythme & tension, Style & répétitions, Dialogues, Show don't tell, Orthographe/Syntaxe*), **annotations ancrées sur les phrases** et fil de discussion pour approfondir (`google/gemini-4-neon`).
5. **Mode 2 — Mode Apprentissage (Ateliers d'écriture) & Profil Auteur** :
   - **Profil Auteur adaptable** : 5 paliers (`Débutant total` → `Écrivain confirmé`) + genres favoris et objectifs optionnels, injectés dans les agents IA pour calibrer la difficulté des exercices, le vocabulaire narratologique, la posture du Prof et les commentaires/copies des élèves.
   - **Professeur d'écriture (`google/gemini-4-neon`)** : ton configurable (*Bienveillant & exigeant*, *Éditeur strict*, *Coach créatif*), catalogue d'exercices par technique + exercices sur-mesure, **Carnet de progression** mémorisant forces et tics récurrents d'un atelier à l'autre, critique/correction structurée et cycle **V1 → V2**.
   - **Classe de 3 à 5 élèves aléatoires (`google/gemini-helium`)** : générés au début de l'exercice avec prénom, âge, parcours, sensibilité littéraire, caractère et tics de langage (*Nouveau groupe* / *Garder cette classe*), qui lisent et commentent le texte, peuvent **débattre** avec l'utilisateur et **écrire leur propre court extrait** sur la même consigne (*« Voir les copies des élèves »*).
6. **Mode 3 — Écriture Automatique (Scénarios JDR, Enquêtes & Nouvelles illustrées Nano Banana 3)** :
   - Brief libre (univers, type d'histoire : *Scénario JDR*, *Jeu d'enquête / Murder party*, *Nouvelle*, *Conte illustré*, *Sur-mesure*, ton, style visuel, et sélecteur optionnel **« Écrit à la façon de… »** proposant un catalogue recherchable/filtrable de **100 auteurs célèbres** par genre — ou saisie libre).
   - Pipeline itératif en **4 étapes** (`google/gemini-4-neon`) avec **allers-retours illimités** (édition manuelle + retouche ciblée par consigne IA à chaque étape sans écraser les autres) : **1) Personnages**, **2) Lieux**, **3) Événements clés / Indices**, **4) Scénario ou récit complet** (en scènes/chapitres, dans la patte stylistique de l'auteur choisi si renseigné).
   - **Illustrations générées par Nano Banana 3** (`google/gemini-nano-banana-3` via `providers_images.generate_image`) sur la couverture, les personnages, les lieux et les scènes clés, sauvegardées localement sur disque dans le coffre (100 % consultables hors-ligne après génération) et régénérables à la pièce.
   - **Pont 1-clic vers Mode Écriture** : convertit le scénario généré en Ouvrage multi-chapitres + Fiches Univers pour le retravailler au traitement de texte et l'exporter.
7. **Panel de 10 Écrivains Célèbres Contemporains (`google/gemini-4-neon`)** utilisables dans les modes Écriture & Apprentissage (et en invité d'honneur d'atelier), chacun écrivant avec sa voix et ses obsessions littéraires : **Stephen King**, **Haruki Murakami**, **Margaret Atwood**, **Brandon Sanderson**, **Pierre Lemaitre**, **Alain Damasio**, **Virginie Despentes**, **Amélie Nothomb**, **Elena Ferrante**, **George R. R. Martin**, plus la création d'**écrivains personnalisés**.

---

## 2. Décisions Validées (One-Way Doors)

| Décision | Choix validé | Impact / Contrainte |
| --- | --- | --- |
| **Sauvegarde locale DD** | Coffre disque serveur automatique (`WRITING_VAULT_DIR`, monté `./data/writing_vault:/app/writing_vault`) + lien dossier PC optionnel navigateur (File System Access API) + exports `.docx`/`.pdf`/`.md`/`.txt` | Ajout volume `compose.yaml`, `config.py`, hook `prepare-shutdown`, `writing_vault.py` atomique |
| **Moteur d'édition** | **TipTap / ProseMirror** (nouvelles dépendances npm frontend) + structure Ouvrage/Chapitres/Fiches Univers | Dépendances `@tiptap/react`, `@tiptap/pm`, `@tiptap/starter-kit`, `@tiptap/extension-underline`, `@tiptap/extension-text-align`, `@tiptap/extension-placeholder`, `@tiptap/extension-character-count`, `@tiptap/extension-highlight` (approbation npm requise avant installation) |
| **Schéma DB** | Nouvelle migration Alembic `0059_add_writing_studio` (8 tables `writing_*` cloisonnées par `user_id ON DELETE CASCADE`) | Aucun impact sur les tables existantes ; 100 % additif |
| **Modèles IA** | `google/gemini-helium` pour les **élèves** et l'**aide lexicale/champs lexicaux** ; `google/gemini-4-neon` pour le **professeur**, le **relecteur**, les **écrivains célèbres** et le **scénariste auto** ; `google/gemini-nano-banana-3` pour les **illustrations du Mode 3** | Routage strict via `providers.py` / `providers_images.py` / Google Cloud (`ADR-0003`), garde `is_offline_mode()` (`503 OFFLINE_MODE`) |
| **Panel d'écrivains** | 10 écrivains 100 % contemporains (incluant Stephen King) + CRUD écrivains personnalisés (`writing_custom_writers`) | Identifiants stables en catalogue (`stephen_king`, `haruki_murakami`, `margaret_atwood`, `brandon_sanderson`, `pierre_lemaitre`, `alain_damasio`, `virginie_despentes`, `amelie_nothomb`, `elena_ferrante`, `george_rr_martin`) |
| **Ergonomie** | 3 volets escamotables, Mode Zen sans distraction (`F11`), 3 ambiances papier (*Ivoire*, *Clair*, *Nuit douce*), polices littéraires, menu flottant sur sélection (*Mise en forme + Avis + Synonymes*) | Composant modulaire + CSS scopé (respect des tokens `design-tokens.css` sans `@import` Google Fonts hors-ligne) |

---

## 3. Deltas de Spécification (`specs/08-creative-studios-media.md`, `specs/00-architecture.md`, `GLOSSARY.md`)

### ADDED

- **Modèles de données (`backend/app/writing_models.py`, migration `0059_add_writing_studio`)** :
  - `writing_projects` (`id`, `user_id`, `kind` = `'book' | 'short'`, `title`, `subtitle`, `genre`, `synopsis`, `target_word_count`, `status` = `'planning' | 'drafting' | 'revising' | 'finished'`, `settings_json`, `created_at`, `updated_at`).
  - `writing_chapters` (`id`, `project_id` FK `ON DELETE CASCADE`, `user_id`, `position`, `title`, `summary`, `status` = `'planned' | 'drafting' | 'revising' | 'done'`, `target_word_count`, `content_json`, `content_html`, `content_text`, `word_count`, `created_at`, `updated_at`).
  - `writing_notes` (`id`, `project_id` FK `ON DELETE CASCADE`, `user_id`, `category` = `'character' | 'place' | 'plot' | 'research' | 'lexicon' | 'other'`, `title`, `content_md`, `created_at`, `updated_at`).
  - `writing_reviews` (`id`, `project_id` FK `ON DELETE CASCADE`, `chapter_id` FK nullable `ON DELETE SET NULL`, `user_id`, `reviewer_kind` = `'editor' | 'writer'`, `reviewer_id`, `reviewer_name`, `focus`, `selected_excerpt`, `summary_md`, `annotations_json`, `messages_json`, `model_used`, `created_at`, `updated_at`).
  - `writing_workshops` (`id`, `user_id`, `title`, `category`, `technique`, `professor_tone` = `'benevolent' | 'strict' | 'creative'`, `prompt_md`, `target_words`, `status` = `'drafting' | 'v1_reviewed' | 'v2_reviewed' | 'completed'`, `students_json`, `v1_html`, `v1_text`, `v2_html`, `v2_text`, `student_comments_json`, `student_drafts_json`, `professor_v1_json`, `professor_v2_json`, `writer_guest_json`, `discussion_json`, `created_at`, `updated_at`).
  - `writing_progress` (`id`, `user_id` UNIQUE, `author_level` = `'beginner' | 'novice' | 'intermediate' | 'advanced' | 'confirmed'` défaut `'intermediate'`, `preferred_genres_json`, `writing_goals`, `strengths_json`, `recurring_tics_json`, `completed_count`, `history_json`, `updated_at`) — Profil auteur & Carnet de progression du Professeur.
  - `writing_custom_writers` (`id`, `user_id`, `name`, `tagline`, `style_focus`, `voice_instructions`, `priorities_json`, `created_at`, `updated_at`).
  - `writing_auto_stories` (`id`, `user_id`, `story_type` = `'rpg_scenario' | 'investigation' | 'short_story' | 'tale' | 'custom'`, `title`, `brief_md`, `universe_md`, `tone`, `art_style`, `style_author`, `characters_json`, `locations_json`, `events_json`, `scenario_sections_json`, `images_json`, `revisions_history_json`, `linked_project_id` FK nullable `ON DELETE SET NULL`, `created_at`, `updated_at`).
  - **Invariant d'isolation** : toute lecture, modification ou suppression filtre strictement par `user_id` ; tout accès croisé retourne `404`.

- **Coffre Disque Local (`backend/app/writing_vault.py`, `WRITING_VAULT_DIR`)** :
  - Miroir atomique (écriture temporaire + `os.replace`) dans `<WRITING_VAULT_DIR>/<safe_user_id>/projects/<project_slug>_<id8>/` : `project.json`, `chapters/<pos>_<slug>.md` + `.html`, `notes/*.md`, `snapshots/<timestamp>.json` (plafonné à 20 snapshots rotatifs par ouvrage), `workshops/<id8>.json` et `auto_stories/<id8>/` (`story.json`, `scenario.md`, `images/*.png|webp`).
  - Garde anti-écrasement vide, path traversal strictement bloqué (`safe_user_id`, `slugify` borné, `.resolve().is_relative_to(root)`).
  - Déclenché automatiquement à chaque sauvegarde d'ouvrage/chapitre/atelier et lors de `POST /api/system/prepare-shutdown`.
  - Routes de sauvegarde/restauration & export 100 % hors-ligne : `GET /api/writing/vault/status`, `GET /api/writing/projects/{id}/export?format=docx|md|txt|html` (`Content-Disposition: attachment`, `X-Content-Type-Options: nosniff`, export `.docx` OOXML natif sans appel réseau).

- **API REST `/api/writing/*` (`backend/app/routers/writing.py` + `writing_workshops_router.py`)** :
  - **Ouvrages, Chapitres & Univers (100 % hors-ligne)** :
    - `GET / POST /api/writing/projects`, `GET / PATCH / DELETE /api/writing/projects/{project_id}`
    - `POST /api/writing/projects/{project_id}/chapters`, `PATCH / DELETE /api/writing/chapters/{chapter_id}`, `POST /api/writing/projects/{project_id}/chapters/reorder`
    - `POST /api/writing/projects/{project_id}/notes`, `PATCH / DELETE /api/writing/notes/{note_id}`
    - `GET /api/writing/projects/{project_id}/snapshots`, `POST /api/writing/projects/{project_id}/snapshots`
  - **Écrivains célèbres & personnalisés** :
    - `GET /api/writing/writers` (les 10 écrivains contemporains + écrivains personnalisés de l'utilisateur)
    - `POST / PATCH / DELETE /api/writing/writers/custom`
  - **Mode 1 — Relecture IA & Lexique** (retourne `503 OFFLINE_MODE` si hors-ligne ; réponses locales déterministes si `DEMO_MODE=true`) :
    - `POST /api/writing/projects/{project_id}/review` (`chapter_id`, `excerpt?`, `reviewer_kind`: `'editor' | 'writer'`, `writer_id?`, `focus`: `'global' | 'rhythm' | 'style' | 'dialogue' | 'show_dont_tell' | 'spelling'`, `include_universe_notes`: bool) → modèle `google/gemini-4-neon`, retourne bilan + `annotations[]` (`{ quote, category, severity, comment, suggestion }`).
    - `POST /api/writing/reviews/{review_id}/reply` → poursuit la discussion avec le relecteur ou l'écrivain (`google/gemini-4-neon`).
    - `POST /api/writing/lexicon` (`mode`: `'synonyms' | 'lexicon'`, `query`, `context_sentence?`) → modèle `google/gemini-helium`, retourne synonymes par registre ou champ lexical structuré (`nouns`, `verbs`, `adjectives`, `sensory`, `expressions`) avec possibilité d'épinglage en note `category="lexicon"`.
  - **Profil Auteur & Mode 2 — Ateliers d'écriture** :
    - `GET / PATCH /api/writing/profile` (100 % hors-ligne : niveau `beginner | novice | intermediate | advanced | confirmed`, genres favoris, objectifs d'écriture + lecture du Carnet de progression). Le profil est injecté automatiquement dans le Professeur (calibrage exercices/pédagogie), les Élèves (calibrage retours & copies) et le Relecteur/Écrivains.
    - `GET /api/writing/workshops/catalog` (catalogue d'exercices par technique + `progress` & `profile` du carnet)
    - `GET / POST /api/writing/workshops` (création depuis catalogue ou sujet sur-mesure généré par le Prof `google/gemini-4-neon` + génération de 3–5 élèves aléatoires `google/gemini-helium`, ou réutilisation d'une classe existante `reuse_students_from_id`)
    - `POST /api/writing/workshops/{id}/reroll-students` (régénère la classe avant soumission, `google/gemini-helium`)
    - `PATCH /api/writing/workshops/{id}/draft` (sauvegarde V1 ou V2, **100 % hors-ligne**)
    - `POST /api/writing/workshops/{id}/submit` (`version`: `'v1' | 'v2'`) → en V1 : commentaires séquentiels/parallèles des élèves (`google/gemini-helium`, chacun avec son style et ses tics) + critique/correction structurée et annotations du Prof (`google/gemini-4-neon`) + mise à jour du Carnet de progression (`writing_progress`) ; en V2 : ré-évaluation comparative du Prof (`google/gemini-4-neon`).
    - `POST /api/writing/workshops/{id}/discuss` (message adressé à un élève précis, toute la classe ou le Prof — `helium` pour élèves, `neon` pour prof).
    - `POST /api/writing/workshops/{id}/student-drafts` (*« Voir les copies des élèves »* : chaque élève écrit un court extrait dans son style sur la même consigne, `google/gemini-helium`).
    - `POST /api/writing/workshops/{id}/invite-writer` (`writer_id`) → invite un écrivain célèbre en invité d'honneur (`google/gemini-4-neon`).
  - **Mode 3 — Écriture Automatique (Scénarios JDR / Enquêtes / Nouvelles + Nano Banana 3)** :
    - `GET /api/writing/auto-stories/style-authors` (100 % hors-ligne : catalogue de **100 auteurs célèbres** classés par genre — Polar/Enquête, Horreur/Fantastique, SF, Fantasy/Aventure, Contemporain, Classiques, Humour/Satire — avec signature stylistique, pour le sélecteur recherchable *« Écrit à la façon de… »*).
    - `GET / POST / DELETE /api/writing/auto-stories`, `GET / PATCH /api/writing/auto-stories/{id}` (édition manuelle 100 % hors-ligne, incluant `style_author`).
    - `POST /api/writing/auto-stories/{id}/generate-step` (`step`: `'characters' | 'locations' | 'events' | 'scenario'`, `instruction?`: consigne d'aller-retour/retouche ciblée) → modèle `google/gemini-4-neon`, génère ou révise l'étape choisie en cohérence avec les étapes validées et journalise l'aller-retour dans `revisions_history_json`.
    - `POST /api/writing/auto-stories/{id}/generate-image` (`slot_id`, `target_kind`: `'cover' | 'character' | 'location' | 'scene'`, `prompt_override?`, `aspect_ratio?`) → appelle `providers_images.generate_image` (`google/gemini-nano-banana-3`, repli `google/gemini-3-pro-image`), sauvegarde localement dans `auto_stories/<id8>/images/` et met à jour `images_json`.
    - `GET /api/writing/auto-stories/{id}/images/{filename}` (sert l'image locale hors-ligne, filtré `user_id` `404` BOLA, regex stricte `^[a-zA-Z0-9_-]+\.(png|webp|jpg)$`, `X-Content-Type-Options: nosniff`).
    - `POST /api/writing/auto-stories/{id}/to-project` (100 % hors-ligne : convertit en 1 clic le scénario en `WritingProject` multi-chapitres + `WritingNote` personnages/lieux/événements dans le Mode 1).

- **Intégration Shell clAIr & Mode Hors-Ligne** :
  - Nouveau module `writing` dans `USER_MODULE_IDS` (`19` modules), `frontend/lib/user-modules.ts`, `studio-standalone-registry.ts` (`/studio/writing`, aliases `ecriture`, `atelier`, `roman`, `litterature`), `ToolsModal`, `SpatialCommandPalette`, `chat-studio-dispatcher.ts` (commandes `/ecriture`, `/atelier`, `/roman`), `StudioStandaloneShell`.
  - Garde sécurité : assainissement strict du HTML stocké/exporté (aucun `<script>`, `onerror`, `javascript:` ; rendu PDF via fenêtre d'impression propre sans CDN externe).

### MODIFIED

- **`specs/00-architecture.md` & `compose.yaml`** : ajout du montage `./data/writing_vault:/app/writing_vault` (`WRITING_VAULT_DIR`) et du hook `backup_all_users_writing_to_disk` dans `POST /api/system/prepare-shutdown`.
- **`specs/08-creative-studios-media.md`** : ajout de la ligne **Studio Création Littéraire (`writing`)** et passage du compteur de modules `18 → 19`.
- **`GLOSSARY.md`** : ajout de l'entrée **Studio Création Littéraire (`WritingProject` / `WritingChapter` / `WritingWorkshop`)**.

### REMOVED

- Aucune suppression de fonctionnalité existante.

### Critères d'Acceptation Vérifiables

- [ ] **Isolation & BOLA** : un utilisateur B ne peut ni lire, ni modifier, ni supprimer, ni exporter un ouvrage, chapitre, note, relecture, atelier ou écrivain personnalisé de l'utilisateur A (`404` systématique).
- [ ] **Ouvrage & Chapitres 1 par 1** : création d'un ouvrage multi-chapitres, ajout/réorganisation/suppression de chapitres, édition du contenu TipTap (JSON + HTML + texte + compteur de mots) et fiches Univers, avec navigation chapitre par chapitre.
- [ ] **100 % Hors-Ligne** : avec `offline_mode=true`, toutes les routes d'écriture, chapitres, notes, sauvegardes coffre disque, snapshots et exports `.docx`/`.md`/`.txt`/`.html` retournent `200`/`201` en `< 100 ms` ; toutes les routes IA (`review`, `reply`, `lexicon`, `submit`, `discuss`, `student-drafts`, `invite-writer`, `reroll-students`) retournent immédiatement `503` (`code="OFFLINE_MODE"`).
- [ ] **Routage Modèles IA** : `writing_review`, `writing_workshop_professor` et `writing_writers` ciblent `google/gemini-4-neon` ; `writing_students` (génération de classe, commentaires, débats élèves, copies élèves) et `writing_lexicon` ciblent `google/gemini-helium`.
- [ ] **Coffre Disque Local** : chaque sauvegarde écrit atomiquement dans `WRITING_VAULT_DIR/<safe_user_id>/...` sans fuite de chemin (`../` rejeté), et `export?format=docx` produit un fichier OOXML valide (magic bytes `PK\x03\x04`, `word/document.xml` présent, `nosniff`, `attachment`).
- [ ] **Aide Lexicale** : `POST /api/writing/lexicon` supporte `mode="synonyms"` et `mode="lexicon"` (ex. « océan »), retourne des catégories structurées exploitables, et peut être épinglé dans `writing_notes` (`category="lexicon"`).
- [ ] **Mode Atelier complet & Profil Auteur** : `GET/PATCH /api/writing/profile` valide et persiste `author_level` (`422` si invalide, 100 % hors-ligne) et l'injecte dans les prompts Prof/Élèves/Écrivains ; création d'atelier avec 3–5 élèves aléatoires aux personnalités/tics distincts, `reroll` et `reuse_students_from_id`, soumission V1 → commentaires élèves + synthèse/annotations Prof + mise à jour `writing_progress`, génération des copies des élèves, débat, cycle V2 et écrivain invité.
- [ ] **Mode 3 — Écriture Automatique & Nano Banana 3** : `GET /api/writing/auto-stories/style-authors` retourne les 100 auteurs classés par genre (hors-ligne) ; création d'un dossier (JDR / enquête / nouvelle, avec `style_author` optionnel), génération séquentielle et allers-retours ciblés (`instruction`) sur les 4 étapes (`characters`, `locations`, `events`, `scenario` via `google/gemini-4-neon`), génération d'illustrations via `google/gemini-nano-banana-3` sauvegardées sur disque et servies avec `user_id` + `nosniff` (`404` BOLA), consultation/édition manuelle et conversion `to-project` 100 % actives hors-ligne.
- [ ] **Qualité & Non-Régression** : `pytest` vert sur toutes les suites `test_writing_*.py`, `npm run typecheck` 0 erreur, `npm run lint` (`--max-warnings 0`) 0 erreur/warning, `npm test` 100 % vert.

---

## 4. Découpage & Suivi des Tranches

> Chaque tranche respecte les caps (`≤ 500 lignes`, `≤ 6 fichiers prod`), sépare `[One-Way]`/`[Two-Way]` et `[Static]`/`[Runtime]`.

- [x] **T1a — Modèles DB, Migration `0059` & Config Coffre Disque**
  `[One-Way] · [Runtime] · [~360 lines / 5 files] · [Seams checked: Yes]`
  - `backend/app/writing_models.py` (8 tables ORM), `backend/migrations/versions/0059_add_writing_studio.py`, `backend/app/config.py` (`writing_vault_dir`), `compose.yaml` (montage `./data/writing_vault:/app/writing_vault`), `backend/app/routers/system.py` (hook `prepare-shutdown`).
- [x] **T1b — Coffre Disque Atomique, Exports (`.docx`/`.md`/`.txt`/`.html`) & Store CRUD**
  `[Two-Way] · [Runtime] · [~450 lines / 4 files] · [Seams checked: Yes]`
  - `backend/app/writing_vault.py` (miroir disque atomique + snapshots rotatifs + garde anti-vide), `backend/app/writing_export.py` (générateur `.docx` OOXML pur Python + `.md`/`.txt`/`.html` sanitisé), `backend/app/writing_store.py` (CRUD ouvrages/chapitres/notes/écrivains perso cloisonné `user_id`), `backend/tests/test_writing_storage.py`.
- [x] **T2a — Catalogue des 10 Écrivains Contemporains, Prompts & Moteur Relecture / Lexique**
  `[Two-Way] · [Runtime] · [~460 lines / 4 files] · [Seams checked: Yes]`
  - `backend/app/writing_writers.py` (les 10 écrivains contemporains + voix/obsessions), `backend/app/writing_review.py` (relecture `gemini-4-neon` + annotations ancrées + discussion), `backend/app/writing_lexicon.py` (synonymes & champs lexicaux `gemini-helium`), `backend/tests/test_writing_review_lexicon.py`.
- [x] **T2b — Moteur Ateliers d'Écriture (Prof `neon`, Élèves `helium`, Copies & Progression)**
  `[Two-Way] · [Runtime] · [~480 lines / 4 files] · [Seams checked: Yes]`
  - `backend/app/writing_workshops_catalog.py` (exercices par technique + générateur consigne sur-mesure), `backend/app/writing_workshops_engine.py` (classe aléatoire 3–5 élèves `helium`, commentaires, débats, copies élèves `helium`, critique V1/V2 & carnet de progression Prof `neon`, invité d'honneur `neon`), `backend/app/routers/writing.py` + `backend/app/routers/writing_workshops.py`, enregistrement dans `backend/app/main.py`, `backend/tests/test_writing_workshops.py`.
- [x] **T2c — Moteur Écriture Automatique (4 Étapes, Allers-Retours `neon`, Images Nano Banana 3 & Pont Mode 1)**
  `[Two-Way] · [Runtime] · [~440 lines / 4 files] · [Seams checked: Yes]`
  - `backend/app/writing_style_authors.py` (100 auteurs célèbres), `backend/app/writing_auto_story.py` (génération & révision itérative 4 étapes `characters`/`locations`/`events`/`scenario` via `google/gemini-4-neon`, génération d'images `google/gemini-nano-banana-3` sur disque, conversion `to-project`), `backend/app/routers/writing_auto.py`, enregistrement `main.py`, `backend/tests/test_writing_auto_story.py`.
- [x] **T3a — Installation TipTap, Enregistrement Module `writing` & Client API / Cache Hors-Ligne**
  `[One-Way] · [Static+Runtime] · [~350 lines / 6 files] · [Seams checked: Yes]`
  - Installation paquets `@tiptap/*` dans `frontend/package.json`, `backend/app/user_modules.py` + `frontend/lib/user-modules.ts` + `frontend/lib/studio-standalone-registry.ts` + `frontend/lib/chat-studio-dispatcher.ts`, `frontend/lib/writing-api.ts`, `frontend/lib/writing-local-fs.ts`.
- [x] **T3b — Traitement de Texte TipTap Ultra-Ergonomique & Barre d'Ouvrage/Chapitres**
  `[Two-Way] · [Runtime] · [~480 lines / 5 files] · [Seams checked: Yes]`
  - `frontend/components/writing-editor.tsx`, `frontend/components/writing-sidebar.tsx`, `frontend/components/writing-studio.module.css`.
- [x] **T4a — Salon Littéraire (Mode Écriture : Relecture, Annotations, 10 Écrivains & Boîte Lexique)**
  `[Two-Way] · [Runtime] · [~460 lines / 4 files] · [Seams checked: Yes]`
  - `frontend/components/writing-review-panel.tsx`, `frontend/components/writing-writers-panel.tsx`, `frontend/components/writing-lexicon-panel.tsx`.
- [x] **T4b — Mode Apprentissage (Ateliers, Profil Auteur, Classe d'Élèves, Copies, Débat & Prof)**
  `[Two-Way] · [Runtime] · [~480 lines / 4 files] · [Seams checked: Yes]`
  - `frontend/components/writing-workshop-panel.tsx`.
- [x] **T4c — Mode 3 Écriture Automatique (4 Étapes, Allers-Retours, Galerie Nano Banana 3) & Coque 3 Onglets**
  `[Two-Way] · [Runtime] · [~480 lines / 3 files] · [Seams checked: Yes]`
  - `frontend/components/writing-auto-story-panel.tsx`, `frontend/components/writing-studio-modal.tsx`.
- [x] **T5 — Intégration Finale clAIr, Tests Frontend, Vérification Adversariale & Fusion Specs**
  `[Two-Way] · [Runtime] · [~280 lines / 6 files] · [Seams checked: Yes]`
  - Branchement dans `ToolsModal`, `StudioStandaloneShell`, `SpatialCommandPalette`, `chat-app.tsx` ; tests `frontend/tests/writing-studio.test.mjs`, `cross-tab-bridge.test.mjs`, `user-modules.test.mjs` ; fusion dans `specs/08-creative-studios-media.md` & `specs/00-architecture.md`.

---

## 5. Journal de Preuves

- **Backend (`pytest`)** : `.venv/bin/python -m pytest tests/test_writing_storage.py tests/test_writing_review_lexicon.py tests/test_writing_workshops.py tests/test_writing_auto_story.py tests/test_learning_chat_tools.py tests/test_books_backup_offline.py -v` → **`11 passed`** (`22.98s`).
- **Frontend (`tsc` / `eslint` / `npm test`)** :
  - `npm run typecheck` (`tsc --noEmit`) → **0 erreur**.
  - `npx eslint --max-warnings 0` sur tous les fichiers créés et modifiés → **0 erreur, 0 warning**.
  - `npm test` → **`318/318 pass`**, `0 fail`.

---

## 6. Prochaine Tranche

Aucune — plan **TERMINÉ** et fusionné dans `specs/08-creative-studios-media.md` et `specs/00-architecture.md`.
