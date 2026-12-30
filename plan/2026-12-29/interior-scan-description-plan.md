# Plan & Spécification — Studio Intérieur : Scan Photos → Description Ultra-Précise → Plan 2D Éditable

- **Créé le** : 2026-12-29
- **Statut** : TERMINÉ (toutes les tranches T1→T4 vérifiées et fusionnées dans `specs/08-creative-studios-media.md`)

---

## 1. Demande & Objectif Vérifiable

Mettre en place un **processus architectural guidé en 3 temps** dans le Studio Aménagement d'Intérieur (`/studio/interior`) :
1. **Scan des photos → Description ultra-précise du lieu (éditable)** : l'utilisateur importe plusieurs photos de la pièce ; un bouton **« Scanner le lieu »** fait analyser toutes les photos par l'agent multimodal pour produire une **description architecturale mur par mur** (dimensions estimées, ouvertures, revêtements, plomberie/chauffage, mobilier exact et position gauche/droite/fond/entrée), **modifiable librement** par l'utilisateur et persistée sur la pièce.
2. **Description (+ photos) → Plan 2D vectoriel généré par l'IA & 100 % modifiable** : à partir de la description validée/corrigée (et des photos), un bouton **« Générer le plan 2D »** fait déduire par l'agent les éléments structurés du plan (`walls`, `doors`, `windows`, `furniture`, `text` sur la grille métrique `1000×700`, `50 px = 1 m`), chargés directement dans l'éditeur interactif `InteriorFloorplanDrawer` où chaque mur/porte/fenêtre/meuble reste **déplaçable, redimensionnable, pivotable et supprimable**, avec double sauvegarde (**JSON vectoriel éditable** + **PNG rendu**).
3. **Modifications (Architecte IA & Rendus Avant/Après)** : les discussions Architecte et les rendus Nano Banana 3 (même angle ou changement d'angle) s'appuient systématiquement sur le triptyque **Photos + Description éditée + Plan 2D** comme source de vérité spatiale unique.

---

## 2. Décisions d'Architecture (One-Way Doors à valider)

1. **Évolution additive du schéma (`0065_add_interior_room_scan_and_floorplan`)** :
   - Ajout de 2 colonnes sur `interior_rooms` (100 % additives, valeur par défaut sûre, zéro perte sur les pièces existantes) :
     - `room_description` (`TEXT`, défaut `""`) : description architecturale ultra-précise mur par mur, générée par IA puis librement éditable par l'utilisateur.
     - `floorplan_json` (`TEXT`, défaut `"[]"`) : tableau JSON des formes vectorielles `PlanShape[]` (`wall | door | window | furniture | freehand | text`) partagé entre la génération IA et l'éditeur interactif `InteriorFloorplanDrawer`.
2. **Format unifié du Plan 2D** :
   - Le moteur IA de déduction de plan produit directement le schéma JSON exact consommé par `InteriorFloorplanDrawer` (`kind`, coordonnées `x/y/a/b/w/h` bornées dans `[50..950] × [50..650]`, arrondies sur la grille `25 px = 0,5 m`).
   - L'utilisateur peut ouvrir le plan généré, bouger un mur ou un meuble, et cliquer **« Enregistrer »** : cela met à jour `floorplan_json` (pour ré-édition future sans perte) **et** génère/met à jour l'image PNG `floorplan` (pour Nano Banana 3 et l'Architecte IA).
3. **Modèles IA & Hors-ligne** :
   - Les deux nouvelles actions IA (`POST /rooms/{id}/scan-description` et `POST /rooms/{id}/generate-floorplan`) utilisent la tâche `interior_architect` (`ai_models.yaml`, promouvable via `IA+`), sont protégées par `Depends(require_online_mode)` (`503 OFFLINE_MODE` hors-ligne), et fournissent une réponse déterministe en `DEMO_MODE=true`.
   - L'édition manuelle de la description (`PATCH /rooms/{id}`) et l'édition manuelle du plan 2D restent **100 % hors-ligne**.

---

## 3. Deltas de Spécification (`specs/08-creative-studios-media.md`)

### ADDED

- **Scan Photo → Description Architecturale (`POST /api/interior/rooms/{room_id}/scan-description`)** :
  - Requiert au moins 1 photo (`kind="photo"`) dans la pièce (sinon `422`), protégé par `current_user` (`404` BOLA) et `require_online_mode` (`503 OFFLINE_MODE`).
  - Analyse jusqu'à 6 photos d'angles de la pièce (+ notes existantes) via `interior_architect` et retourne une description structurée en français couvrant : *Forme & dimensions estimées*, *Mur du fond*, *Mur de gauche*, *Mur de droite*, *Mur d'entrée*, *Sol / Plafond / Éclairage*, *Mobilier & équipements fixes* (avec positions relatives exactes).
  - Persiste le résultat dans `interior_rooms.room_description` et retourne `{ "room_description": str, "model_used": str }`.
- **Déduction du Plan 2D depuis la Description (`POST /api/interior/rooms/{room_id}/generate-floorplan`)** :
  - Requiert soit une `room_description` non vide, soit au moins 1 photo (sinon `422`), protégé par `current_user` (`404` BOLA) et `require_online_mode` (`503 OFFLINE_MODE`).
  - Demande au LLM (`interior_architect`) de produire un tableau JSON de formes `PlanShape[]` (`wall`, `door`, `window`, `furniture`, `text`) dans le repère `1000×700` (`50 px = 1 m`), puis valide/borne/assainit strictement chaque forme côté backend (`interior_floorplan_ai.py`) : coordonnées bornées `[25..975] × [25..675]`, max 80 formes, longueurs minimales respectées.
  - Persiste dans `interior_rooms.floorplan_json` et retourne `{ "shapes": list[dict], "model_used": str }`.
- **Édition & Persistance Hors-Ligne (`PATCH /api/interior/rooms/{room_id}`)** :
  - Accepte désormais `room_description: str | None` (max `16_000` car.) et `floorplan_json: list[dict] | None` (validé/assaini côté backend, max 120 formes).
  - `GET /api/interior/rooms/{room_id}` retourne `room_description` et `floorplan_shapes` (liste parsée).

### MODIFIED

- **Contexte Architecte IA (`interior_architect.py`) & Rendu Photoréaliste (`interior_renderer.py`)** :
  - Ancien comportement : n'injectaient que `room.notes`, la palette, les photos et le PNG du plan.
  - Nouveau comportement : injectent prioritairement `room.room_description` (description ultra-précise validée/éditée par l'utilisateur) + un résumé structuré des éléments de `floorplan_json` (murs cotés, portes, fenêtres, meubles) dans :
    1. Le contexte système/utilisateur de l'**Architecte IA** (`/chat`).
    2. Le prompt de rendu et la **pré-vérification spatiale 3D** (`_compute_spatial_camera_brief`) de **Nano Banana 3** (`/renders`), comme source de vérité absolue sur la place de chaque mur, ouverture et meuble.
- **UI Studio Aménagement d'Intérieur (`interior-studio-modal.tsx` & `interior-floorplan-drawer.tsx`)** :
  - Ajout dans le rail gauche d'une section guidée **« 1. Scan & Description du lieu »** : bouton **« Scanner les photos »**, éditeur de description pliable/éditable avec sauvegarde auto/manuelle, puis bouton **« 2. Générer le plan 2D »** (ouvre directement l'éditeur 2D pré-rempli avec le plan généré par l'IA, prêt à être ajusté).
  - `InteriorFloorplanDrawer` charge initialement `room.floorplan_shapes` s'ils existent (au lieu d'écraser par le préréglage Rectangle), dispose d'un bouton **« Régénérer par IA »** intégré, et sauvegarde à la fois `floorplan_json` (`PATCH /rooms/{id}`) et l'image PNG (`POST /rooms/{id}/assets` `kind="floorplan"`).

### Critères d'Acceptation Vérifiables

- [x] **A1 (Migration `0065` & Persistance)** : `0065_add_interior_room_scan_and_floorplan` s'exécute proprement (`upgrade` → `downgrade` → `upgrade`), et `PATCH /api/interior/rooms/{id}` persiste `room_description` et `floorplan_shapes` hors-ligne avec isolation BOLA `404`.
- [x] **A2 (Scan Photos → Description)** : `POST /api/interior/rooms/{id}/scan-description` rejette en `422` sans photo, retourne `503 OFFLINE_MODE` hors-ligne, et persiste une description structurée exploitable en mode démo et en ligne.
- [x] **A3 (Description → Plan 2D JSON validé)** : `POST /api/interior/rooms/{id}/generate-floorplan` génère et assainit un tableau valide de `PlanShape[]` (murs, portes, fenêtres, meubles), rejette/nettoie les formes invalides, retourne `503 OFFLINE_MODE` hors-ligne, et persiste `floorplan_json`.
- [x] **A4 (Injection dans Architecte & Rendus)** : `compile_interior_render_prompt` et `run_interior_architect_turn` incluent `room.room_description` et le résumé `floorplan_json` dès qu'ils sont renseignés.
- [x] **A5 (UI & Éditeur 2D pré-rempli)** : Le rail gauche expose le parcours *Photos → Scanner → Description éditable → Générer/Éditer le plan 2D*, `InteriorFloorplanDrawer` charge et sauvegarde `floorplan_shapes` + PNG, et passe `tsc --noEmit`, `eslint --max-warnings 0` et `node --test tests/interior-studio.test.mjs`.

---

## 4. Découpage & Suivi des Tranches

- [x] **T1 — Schéma DB `0065`, Validation `floorplan_json` & Routes CRUD**
  `[One-Way] · [Runtime] · [~160 lines / 5 files] · [Seams checked: Yes]`
  - `backend/app/interior_models.py` (`room_description`, `floorplan_json`)
  - `backend/migrations/versions/0065_add_interior_room_scan_and_floorplan.py` (`upgrade` + `downgrade`)
  - `backend/app/db_bootstrap.py` (ajout idempotent des 2 colonnes sur SQLite/PG existants)
  - `backend/app/interior_floorplan_ai.py` (sanitiseur `sanitize_floorplan_shapes` + résumé texte `summarize_floorplan_shapes` + moteurs IA scan & génération de plan)
  - `backend/app/routers/interior.py` (sérialisation + `PATCH` + `POST /scan-description` + `POST /generate-floorplan`)

- [x] **T2 — Injection Triptyque (Photos + Description + Plan) dans Architecte & Rendus + Tests Backend**
  `[Two-Way] · [Runtime] · [~180 lines / 3 files] · [Seams checked: Yes]`
  - `backend/app/interior_architect.py` (injection `room_description` + résumé `floorplan_json`)
  - `backend/app/interior_renderer.py` (injection `room_description` + résumé `floorplan_json` dans le prompt et `_compute_spatial_camera_brief`)
  - `backend/tests/test_interior_scan_plan_api.py` (tests migration `0065`, scan, génération plan, assainissement JSON, injection prompt, BOLA `404`, `503 OFFLINE_MODE`)

- [x] **T3 — UI Parcours Guidé (Scan, Description Éditable, Plan 2D Pré-rempli & Sauvegarde Double) + Tests Frontend**
  `[Two-Way] · [Runtime] · [~280 lines / 5 files] · [Seams checked: Yes]`
  - `frontend/lib/interior-api.ts` (types `InteriorPlanShape`, `scanInteriorRoomDescription`, `generateInteriorFloorplan`, `updateInteriorRoom` étendu)
  - `frontend/components/interior-floorplan-drawer.tsx` (chargement `initialShapes` + bouton *Générer depuis la description* + double sauvegarde JSON + PNG)
  - `frontend/components/interior-studio-modal.tsx` + `interior-studio-modal.module.css` (panneau *Scan & Description du lieu* éditable + enchaînement vers le plan 2D)
  - `frontend/tests/interior-studio.test.mjs`

- [x] **T4 — Vérification Complète & Merge Specs / Handoff**
  `[Two-Way] · [Static] · [~40 lines / 3 files] · [Seams checked: Yes]`
  - `pytest`, `tsc --noEmit`, `eslint --max-warnings 0`, `node --test`
  - Mise à jour `specs/08-creative-studios-media.md`, `plan/` (`TERMINÉ`) et `HANDOFF.md`.

---

## 5. Journal de Preuves

- **Backend (`pytest`)** : `9 passed` sur `tests/test_interior_scan_plan_api.py tests/test_interior_ai_api.py tests/test_interior_storage_api.py` (migration `0065` upgrade/downgrade/upgrade, scan photos → description, génération plan 2D JSON + sanitisation, injection triptyque dans le prompt, BOLA `404`, `503 OFFLINE_MODE`).
- **Frontend (`tsc` / `eslint` / `node:test`)** : `npm run typecheck` (`0` erreur), `eslint --max-warnings 0` (`0` erreur / `0` warning), `node --test tests/interior-studio.test.mjs` (`3/3 pass`).

---

## 6. Prochaine Tranche

Aucune — plan **TERMINÉ**.
