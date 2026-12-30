# Plan — Studio Cours : Zone « Définitions à connaître » (révélation au clic)

- **Créé le** : 2026-12-30
- **Statut** : TERMINÉ

## 1. Demande & Objectif Vérifiable
Ajouter dans la partie **Le Cours** (`CourseTripleViewer`) une zone **« Définitions à connaître »** affichant pour chaque terme clé du cours :
- **le mot** (en clair, immédiatement lisible), suivi de `:` ;
- **sa définition cachée (floutée)** qui apparaît en cliquant dessus (et peut être re-floutée pour s'auto-tester).

### Critères de succès mesurables
- Un bouton **`Définitions`** apparaît dans l'en-tête de `CourseTripleViewer` (à côté de *À quoi ça sert ?*, *Synthèse V/F* et *Oscours !*, mutuellement exclusif avec les deux autres panneaux).
- À l'ouverture, la zone charge les définitions persistées (`GET /api/flashback/themes/{theme_id}/definitions`, 100 % hors-ligne) et, si elles n'existent pas encore et que l'app est en ligne, lance automatiquement leur extraction IA (`POST /api/flashback/themes/{theme_id}/definitions`).
- Chaque ligne affiche **`Mot :`** + une zone définition floutée (`filter: blur(7px)`, `user-select: none`) cliquable (et activable au clavier `Entrée`/`Espace`) pour révéler/masquer la définition avec rendu LaTeX (`SmartMathContent`).
- Barre d'actions compacte : compteur `X / N révélées`, boutons **`Tout révéler`** / **`Tout masquer`**, **`Régénérer`** (bloqué hors-ligne `503 OFFLINE_MODE`) et ajout/suppression manuelle locale (100 % hors-ligne).
- Isolation multi-utilisateurs stricte (`user_id` → `404` BOLA).

## 2. Décisions à Valider (One-Way Door)
- **Migration Alembic additive `0066_add_theme_definitions`** : ajout d'une colonne nullable `fb_themes.definitions_json` (`JSON` / `JSONB`, même convention que `why_it_matters_json` et `synthesis_tf_json`), doublée d'un garde idempotent dans `db_bootstrap.py`.

## 3. Deltas de Spécification (`specs/07-learning-studios.md`)

### ADDED
- **[Studio Cours · Zone « Définitions à connaître » (`0066_add_theme_definitions`)]** :
  - Colonne nullable `fb_themes.definitions_json` stockant `{ theme_title, items: [{ id, term, definition, is_custom }], updated_at }`.
  - Moteur Sprout `backend/app/flashback/definitions_engine.py` + 4 routes dans `knowledge_router.py` sous `require_current_user` (cloisonnées `user_id` → `404` BOLA) :
    - `GET /api/flashback/themes/{theme_id}/definitions` (actif hors-ligne) ;
    - `POST /api/flashback/themes/{theme_id}/definitions` (`force: bool = False`, `503 OFFLINE_MODE` hors-ligne, extrait 6 à 18 définitions fidèles au cours via `ModelRouter`, conserve les définitions manuelles `is_custom: true` lors d'une régénération, repli démo déterministe) ;
    - `POST /api/flashback/themes/{theme_id}/definitions/custom` (ajout manuel `term` + `definition`, actif hors-ligne) ;
    - `DELETE /api/flashback/themes/{theme_id}/definitions/{item_id}` (suppression d'une définition, actif hors-ligne).
  - Composant Sprout `CourseDefinitionsPanel.tsx` (+ `.module.css`) monté dans `CourseTripleViewer.tsx` : bouton **`Définitions`** dans l'en-tête, liste `Mot : [définition floutée au clic]` accessible au clavier (`aria-expanded`, `prefers-reduced-motion`), rendu mathématique `SmartMathContent`, boutons `Tout révéler` / `Tout masquer`, `Régénérer`, et ajout/suppression manuelle.

### MODIFIED
- **`CourseTripleViewer.tsx`** : ouverture mutuellement exclusive des 3 panneaux au-dessus du cours (*À quoi ça sert ?*, *Définitions*, *Synthèse V/F*).

### REMOVED
- Aucune règle ni fonctionnalité retirée.

## 4. Découpage & Suivi des Tranches
- [x] **T1 — Backend : Migration `0066` + `definitions_engine.py` + routes `/definitions` + tests pytest**
  `[One-Way (migration additive)] · [Runtime] · [~240 lines / 5 files] · [Seams checked: Yes]`
- [x] **T2 — Frontend : `CourseDefinitionsPanel` (floutage au clic + LaTeX + ajout manuel) + intégration `CourseTripleViewer` + tests Node**
  `[Two-Way] · [Runtime] · [~260 lines / 4 files] · [Seams checked: Yes]`

## 5. Journal de Preuves
- Backend : `alembic heads` → `0066_add_theme_definitions (head)` ; `pytest tests/test_flashback_definitions.py -q` → **`1 passed`** (cycle complet GET/POST/custom/DELETE, conservation custom sur `force=True`, BOLA `404`, `503 OFFLINE_MODE`).
- Frontend : `eslint --max-warnings 0` (0 erreur / 0 warning), `npm run typecheck` (`tsc --noEmit` 0 erreur), `node --test tests/flashback-definitions.test.mjs tests/flashback-ergonomie.test.mjs tests/flashback-ocr-and-regen.test.mjs` → **`9/9 pass`**.

## 6. Prochaine Tranche
Aucune — plan terminé et fusionné dans `specs/07-learning-studios.md`.
