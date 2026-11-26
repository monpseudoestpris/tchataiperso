# Plan : Fabrique & Bibliothèque de Composants Dynamiques (« Mes Composants »)

- **Créé le** : 2026-11-26
- **Statut** : TERMINÉ

## 1. Demande & Objectif Vérifiable
Intégrer dans **cLAIr** un Studio de premier plan **« Mes Composants »** permettant de créer, modifier, organiser en bibliothèque et utiliser des composants/outils dynamiques :
1. **Conception au choix et bidirectionnelle** : **Mode `🧱 Briques Lego`** (zones structurées : *Mission & Prompt*, *Entrées riches*, *Connecteurs & Médias cLAIr*, *Briques UI, Sous-composants & Tchat*, *État persistant*) **ou Mode `🪄 Wizard`** (entretien éclair QCM + champ libre qui génère ou fait évoluer toutes les briques et prompts).
2. **Moteur d'exécution hybride** : rendu **React natif** par défaut piloté par le manifeste JSON + option d'interface HTML/JS sur-mesure isolée (`ADR-0006`).
3. **Intégration complète** : sortie et unification de *« Mes Apps »* hors de *cLAIr Pages*, épinglage des composants favoris dans la *Boîte à outils*, lancement depuis le tchat (`/` et langage naturel), historique des sessions, état persistant propre, pont *« Envoyer vers Tchat / Pages / Présentations »*, Galerie de modèles et Import/Export `.json`.

## 2. Décisions Validées (One-Way Doors)
- **OWD-1 — Rendu Hybride** : React natif instantané par défaut (`render_mode = "native"`) + bascule optionnelle vers une UI HTML/JS isolée (`render_mode = "custom_html"`, sandbox `ADR-0006` + `postMessage`).
- **OWD-2 — Unification avec « Mes Apps »** : retrait de l'onglet *Mes Apps* de *cLAIr Pages* ; migration automatique sans perte des `web_pages` (`kind = 'app'`) vers `dynamic_components` tout en préservant la compatibilité des routes `/api/pages`.
- **OWD-3 — Manifeste Unique, Catalogue Complet & Composabilité DAG** : convergence `Wizard ↔ Briques` sur `ComponentManifest` incluant 100 % des connecteurs cLAIr (SearXNG, Finance EODHD, Documents Illustrés, Mes Vidéos, Mémoire, Topics, Skills), entrées riches (fichiers, YouTube, ticker, contexte tchat), briques médias (Image/SVG, Audio ElevenLabs), briques UI natives (KPI, Bento, Tableaux, Graphiques, Jauges, Quiz, Tchat) et sous-composants réutilisables (vérifiés sans cycle, `max_depth = 2`).
- **OWD-4 — Persistance, Ergonomie Double Posture & Partage Sécurisé** : tables `dynamic_components` + `dynamic_component_runs`, état persistant `user_state_json` scopé `user_id`, posture *Utiliser* plein cadre vs *Concevoir* en Split-Screen temps réel, recettes portables `.json` sans secrets/données perso et clonage optionnel entre membres connectés.

## 3. Découpage & Suivi des Tranches
- [x] **T1 — ADR-0009, Glossaire, Modèles ORM, Migration `0035` & Schéma `ComponentManifest` + Templates**
  `[One-Way] · [Runtime] · [~450 lines / 5 files] · [Seams checked: Yes]`
- [x] **T2 — Moteur d'Exécution Hybride, Connecteurs cLAIr, Médias, Sous-Composants & Wizard Architecte**
  `[Two-Way] · [Runtime] · [~480 lines / 2 files] · [Seams checked: Yes]`
- [x] **T3 — Routeur REST `/api/components/*`, Ponts de Sortie & Intégration Outils Tchat (`/composants`)**
  `[Two-Way] · [Runtime] · [~420 lines / 5 files] · [Seams checked: Yes]`
- [x] **T4 — Client TypeScript & Moteur de Rendu React Natif + Bac à Sable Hybride (`ADR-0006`)**
  `[Two-Way] · [Runtime] · [~480 lines / 4 files] · [Seams checked: Yes]`
- [x] **T5 — Studio « Mes Composants » : Bibliothèque, Posture Utiliser & Atelier Split-Screen (`Wizard ↔ Briques`)**
  `[Two-Way] · [Runtime] · [~500 lines / 4 files] · [Seams checked: Yes]`
- [x] **T6 — Unification UI (`ToolsModal`, *cLAIr Pages*, `CodeCanvas`, `/`), Tests E2E & Audit Adversarial**
  `[Two-Way] · [Runtime] · [~280 lines / 6 files] · [Seams checked: Yes]`

## 4. Journal de Preuves
- **Backend `pytest` ciblé (T1–T3 + migrations + outils Studio)** (`cd backend && HTTPS_PROXY=http://127.0.0.1:9 HTTP_PROXY=http://127.0.0.1:9 .venv/bin/python -m pytest tests/test_migrations.py tests/test_components_api.py tests/test_dynamic_component_manifest.py tests/test_dynamic_component_engine.py tests/test_chat_studio_tools.py -q`) : **PASS** (`13 passed, 0 failed`).
- **Backend `pytest` complet** (`cd backend && HTTPS_PROXY=http://127.0.0.1:9 HTTP_PROXY=http://127.0.0.1:9 .venv/bin/python -m pytest -q`) : **PASS** (`707 passed, 0 failed` après ajout de `0035_add_dynamic_components` dans `cli.prepare_schema`).
- **Frontend `typecheck`** (`cd frontend && npm run typecheck`) : **PASS** (`0 error`).
- **Frontend `eslint` ciblé (`--max-warnings 0`)** (`cd frontend && npx eslint lib/dynamic-components.ts lib/chat-studio-dispatcher.ts lib/api.ts components/dynamic-component-renderer.tsx components/dynamic-component-builder.tsx components/dynamic-components-modal.tsx components/tools-modal.tsx components/chat-tool-action-card.tsx components/web-page-modal.tsx components/code-canvas.tsx --max-warnings 0`) : **PASS** (`0 error, 0 warning` ; `0` warning ajouté sur `chat-app.tsx`).
- **Frontend `test`** (`cd frontend && npm test`) : **PASS** (`43 passed, 0 failed`).
- **Frontend `build`** (`cd frontend && npm run build`) : **PASS** (`next build` Turbopack OK, `0 error`).

## 5. Prochaine Tranche
Aucune — toutes les tranches (`T1` à `T6`) sont vérifiées et terminées.
