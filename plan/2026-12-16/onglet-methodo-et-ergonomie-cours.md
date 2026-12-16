# Plan — Studio Cours · Onglet « Méthodo & Automatismes » + Lot 1 Ergonomie

- **Créé le** : 2026-12-16
- **Statut** : TERMINÉ *(T1 & T2 livrées, vérifiées, colonne `0055` appliquée et deltas fusionnés dans `specs/07-learning-studios.md`)*

## 1. Demande & Objectif Vérifiable
1. **Nouvel onglet « Méthodo & Automatismes »** dans le Studio Cours (`WorkshopsPanel`) :
   - Extrait automatiquement du cours ouvert (via `google/gemini-4-neon`, calibré sur la réglette `1..10`) une banque de **fiches Q/R « Réflexes Méthode »** (*« Si la question demande… → Réflexe immédiat »*), par exemple sur les vecteurs : *« Comment démontrer qu'un point $D$ appartient à la droite $(AC)$ ? » → « Montrer que $\overrightarrow{AC}$ et $\overrightarrow{AD}$ sont colinéaires ($\det = 0$ ou $\overrightarrow{AD} = k\overrightarrow{AC}$) »*.
   - Fonctionne dans **toutes les matières** (Maths, Physique-Chimie, SVT, Technologie, Histoire-Géo, Français, Langues) avec LaTeX + schémas vectoriels `clair-*` si pertinent.
   - **2 modes complémentaires** :
     - **Fiches Réflexes (Q/R actives)** : réponses masquées par défaut (rappel actif avant révélation), filtre par catégorie, bouton *Tout déplier / Tout masquer*, sauvegarde automatique en base (`fb_themes.methodo_cards_json`), ajout manuel d'un réflexe perso, suppression, et **pont 1-clic vers Flashcards FSRS**.
     - **Entraînement « Flash Réflexe »** : défilement Q/R type drill rapide où l'élève coche *« Automatique ✓ »* ou *« À ancrer ↻ »* (les cartes *À ancrer* reviennent en boucle jusqu'à 100 % d'automatisation).
2. **Lot 1 Ergonomie (issu de l'audit UX)** :
   - **Désencombrement des sous-onglets d'`Exos`** : regroupement propre pour éviter le débordement horizontal — 6 onglets principaux visibles (*Flashcards FSRS*, *Quiz & Examen*, *Exercices*, *Méthodo*, *Commentaire & Rédaction*, *Questions Ratées*) + un menu compact **`Labos actifs ▾`** regroupant *Réciter 10×10*, *Page Blanche*, *Trouver l'Erreur* et *Drill Rapide* (avec pastille active/live si un labo tourne).
   - **Persistance des préférences utilisateur** (`localStorage` scopé par `themeId`) : mémorisation du niveau scolaire, de la difficulté `1..10` et du dernier sous-onglet ouvert dans `WorkshopsPanel`.
   - **Mode Focus Exercice** dans `StemExerciseLab` : panneau de configuration repliable en 1 clic (et replié automatiquement dès qu'on lance un exercice, avec un bandeau compact *« + Config / Nouvel exercice »* pour le rouvrir).

### Critères de succès mesurables
- L'onglet **Méthodo** génère 10 à 14 fiches Q/R d'automatismes via `google/gemini-4-neon`, les sauvegarde automatiquement dans `fb_themes.methodo_cards_json` (`0055`), survit au changement d'onglet (`backgroundJobsStore`), supporte ajout manuel + suppression + export FSRS 1-clic + mode *Flash Réflexe*.
- La barre d'onglets de `WorkshopsPanel` tient sans débordement sur un écran `1280px` grâce au regroupement *Labos actifs ▾*.
- Zéro régression sur `pytest`, `node --test`, `tsc --noEmit` et `eslint --max-warnings 0`.

## 2. Deltas de Spécification (`specs/07-learning-studios.md`)

### ADDED
- **Colonne `fb_themes.methodo_cards_json` (`JSON`, nullable, migration `0055_add_fb_theme_methodo_cards.py`)** : stockage persistant par thème des fiches Q/R « Méthodo & Automatismes » (générées + personnalisées).
- **Module Sprout `backend/app/flashback/methodo_engine.py` + routes `/api/flashback/workshops/themes/{theme_id}/methodo*`** (100 % `require_current_user` + isolation `user_id` → `404` sur accès croisé) :
  - `GET /api/flashback/workshops/themes/{theme_id}/methodo` : retourne les fiches sauvegardées (0 appel IA).
  - `POST /api/flashback/workshops/themes/{theme_id}/methodo/generate` : génère 10–14 fiches Q/R d'automatismes via `google/gemini-4-neon` (avec `difficulty_level: int = 5`, `force_refresh: bool = False`), fusionne en préservant les fiches perso (`is_custom=True`) et sauvegarde en base.
  - `POST /api/flashback/workshops/themes/{theme_id}/methodo/custom` : ajoute une fiche Q/R perso (*question*, *reflex*, *steps*, *pitfall*).
  - `DELETE /api/flashback/workshops/themes/{theme_id}/methodo/{card_id}` : supprime une fiche.
  - `POST /api/flashback/workshops/themes/{theme_id}/methodo/to-flashcards` : convertit les fiches sélectionnées (ou toutes) en Flashcards FSRS v5 dans le thème (sans doublon).
- **Composant `frontend/components/flashback/MethodoAutomatismesPanel.tsx` (+ CSS + `methodoApi.ts`)** :
  - Vue *Fiches Réflexes* (rappel actif masqué par défaut, filtre catégorie, ajout perso, export FSRS 1-clic, réglette `DifficultySlider10`).
  - Vue *Flash Réflexe* (drill interactif *Automatique ✓* / *À ancrer ↻* avec boucle sur les automatismes non acquis).
- **Ergonomie Lot 1** :
  - Menu déroulant compact **`Labos actifs ▾`** dans `WorkshopsPanel` (*Réciter 10×10*, *Page Blanche*, *Trouver l'Erreur*, *Drill Rapide*).
  - Persistance `localStorage` du sous-onglet actif, du niveau scolaire et de la difficulté `1..10`.
  - Panneau de configuration repliable (*Mode Focus*) dans `StemExerciseLab` lorsqu'un exercice est ouvert.

### MODIFIED
- **`WorkshopsPanel`** : intègre l'onglet **Méthodo** et regroupe les 4 labos actifs dans `Labos actifs ▾`.

### REMOVED
- Aucune fonctionnalité supprimée (les 4 labos actifs restent accessibles en 1 clic via `Labos actifs ▾`).

## 3. Décisions Validées (One-Way Doors)
- **Migration Alembic `0055_add_fb_theme_methodo_cards.py`** : ajout réversible de la colonne nullable `fb_themes.methodo_cards_json` (`JSON`), identique au pattern `0054` (`stem_suggestions_json`).

## 4. Découpage & Suivi des Tranches
- [x] **T1 — Backend Méthodo & Automatismes (`0055`, `methodo_engine.py`, `workshops_router.py`) + Tests**
  `[One-Way: migration 0055] · [Runtime] · [~220 lines / 5 files] · [Seams checked: Yes]`
  - Colonne `methodo_cards_json` sur `FbTheme` + migration réversible `0055_add_fb_theme_methodo_cards.py`.
  - Module Sprout `methodo_engine.py` (prompt Prof Agrégé Automatismes sur `google/gemini-4-neon`, fallback démo riche, persistance + ajout perso + suppression + pont FSRS sans doublon).
  - 5 routes dans `workshops_router.py` + suite de tests pytest (`test_flashback_methodo.py`, incluant isolation `404` et validation `422`).
- [x] **T2 — Frontend `MethodoAutomatismesPanel` + Lot 1 Ergonomie (`WorkshopsPanel`, `StemExerciseLab`) + Tests + Rebuild Docker**
  `[Two-Way] · [Runtime] · [~320 lines / 6 files] · [Seams checked: Yes]`
  - Client `frontend/lib/flashback/methodoApi.ts` + composant `MethodoAutomatismesPanel.tsx` (+ CSS), branché sur `backgroundJobsStore`.
  - Regroupement `Labos actifs ▾` dans `WorkshopsPanel.tsx` + persistance préférences + mode Focus repliable dans `StemExerciseLab.tsx`.
  - Tests Node + `eslint --max-warnings 0` + `npm run typecheck`, fusion `specs/07-learning-studios.md` + `HANDOFF.md`, application colonne `0055` + rebuild Docker.

## 5. Journal de Preuves
- Backend : `cd backend && .venv/bin/python -m pytest tests/test_flashback_methodo.py tests/test_flashback_stem_exercises.py tests/test_flashback_foundation.py` → `16 passed` (cycle complet Méthodo, ajout perso préservé au refresh, export FSRS dédupliqué, rejet `422`, isolation `404`).
- Frontend : `node --test tests/flashback-studio.test.mjs tests/flashback-latex.test.mjs tests/scientific-diagrams-engines.test.mjs` → `20/20 pass` ; `eslint --max-warnings 0` (5 fichiers touchés) → 0 erreur/0 warning ; `npm run typecheck` (`tsc --noEmit`) → 0 erreur.

## 6. Prochaine Tranche
Aucune — plan clos.
