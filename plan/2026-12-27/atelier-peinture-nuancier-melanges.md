# Plan — Atelier Peinture : Zone « Teintes & Mélanges d'une Couleur »

- **Créé le** : 2026-12-27
- **Statut** : TERMINÉ
- **Domaine** : `specs/08-creative-studios-media.md` (Atelier Peinture Figurines `miniature-paint`)

## 1. Demande & Objectif Vérifiable

Ajouter dans l'**Atelier Peinture Figurines** une zone dédiée permettant, à partir de n'importe quelle couleur choisie (ex. **Violet**, Rouge, Bleu, Vert, Jaune, Orange, Turquoise, Rose/Magenta, Marron/Cuir, Peau, Blanc/Os, Gris/Noir, ou toute teinte HEX libre), de savoir immédiatement **quoi mélanger** pour obtenir ses différentes déclinaisons :
- **Très foncé** (ombre profonde / creux) et **Foncé** (ombre)
- **Clair** (éclaircissement) et **Très clair** (lumière max / arête)
- **Plus chaud**, **Plus froid** et **Désaturé / Vieilli**

Critères de succès mesurables :
- 100 % hors-ligne, zéro appel API, zéro migration DB.
- Aperçu visuel réaliste de chaque nuance calculé par le modèle physique soustractif **Kubelka-Munk** (`mixKubelkaMunk`) à partir de la couleur choisie et des pigments recommandés.
- Recettes claires en ratios simples (`2:1`, `3:1`, `1:1`, `1:2`…) adaptées à chaque famille chromatique, avec **pièges à éviter** (ex. Blanc pur dans le Rouge → rose crayeux ; Noir pur dans le Jaune → vert kaki ; Noir pur dans le Violet → terne).
- Compatibilité avec la boîte de peintures possédées (`ownedPaintIds`) et passerelle 1-clic vers le Solveur (`Mélanges & Couvrance`).

## 2. Décisions Validées (One-Way Doors)

Aucune décision irréversible (Two-Way Door pur frontend, zéro changement de schéma DB ni d'API backend).
Choix d'intégration proposé :
- **7ᵉ onglet dédié** `Teintes & Mélanges` (`tabId = "shades"`) dans `MiniaturePaintModal` (et pris en charge par `/studio/miniature-paint?tab=shades` dans `studio-standalone-shell.tsx`), avec raccourci direct depuis `Mélanges & Couvrance` et `Roue & Harmonies`.

## 3. Deltas de Spécification (`specs/08-creative-studios-media.md`)

### ADDED
- **Onglet « Teintes & Mélanges » (`MiniaturePaintTabId = "shades"`)** :
  - Accessible directement dans la barre d'onglets de `MiniaturePaintModal` (7 onglets) et via `/studio/miniature-paint?tab=shades`.
  - Sélecteur rapide de **12 familles chromatiques** (`violet`, `red`, `blue`, `green`, `yellow`, `orange`, `turquoise`, `pink_magenta`, `brown`, `skin`, `white_ivory`, `gray_black`) + sélecteur libre HEX synchronisé avec la couleur active `activeHex` de l'atelier.
- **Moteur pur `frontend/lib/miniature-paint-shades.ts`** :
  - `detectColorFamily(hex: string): ShadeColorFamilyId` classe déterministiquement n'importe quel HEX valide (normalisé) dans l'une des 12 familles (en tenant compte de la teinte HSL, de la saturation et de la luminosité, y compris neutres clairs/sombres, bruns et tons chair).
  - `computeColorShadeGuide(baseHex: string, options?: { familyOverride?: ShadeColorFamilyId; ownedPaints?: readonly MiniaturePaint[] }): ColorShadeGuide` retourne :
    - la famille retenue (`familyId`, `familyLabel`),
    - les règles d'or de la famille (`darkenRule`, `lightenRule`, `pitfallWarning`),
    - une **rampe de 5 valeurs** (`very_dark`, `dark`, `base`, `light`, `very_light`) et **3 variations de caractère** (`warmer`, `cooler`, `muted`), soit 8 nuances au total,
    - pour chaque nuance : `id`, `group` (`"value" | "character"`), `label`, `usage`, `ratioLabel`, `additives` (pigments issus de `MINIATURE_PAINTS` avec `parts`, `paintId`, `name`, `hex`), `baseParts`, `predictedHex` calculé via `mixKubelkaMunk`, `recipeText`, `alternativeTip`, `warningNote` (optionnel) et `missingOwnedPaintIds` / `ownedFallbackRecipe` si un additif recommandé n'est pas dans `ownedPaints`.
- **Cas limites & garanties** :
  - Tout HEX invalide est normalisé via `normalizeHex` sans jamais lever d'exception.
  - Les teintes `very_dark` et `dark` ont une luminance relative inférieure à `base` (sauf si `base` est déjà quasi-noire `L < 12%`) ; `light` et `very_light` ont une luminance relative supérieure à `base` (sauf si `base` est déjà quasi-blanche `L > 92%`).
  - Fonctionne 100 % hors-ligne sans aucun appel réseau.

### MODIFIED
- **Atelier Peinture Figurines (`specs/08-creative-studios-media.md`)** : passe de 6 à **7 onglets** natifs (ajout de `Teintes & Mélanges` / `shades`).

### REMOVED
- Aucune fonctionnalité retirée ; les 6 onglets existants (`wheel`, `volumes`, `effects`, `gradients`, `mixer`, `hueshift`) conservent intactes leurs interfaces et tests.

### Critères d'Acceptation Vérifiables
- [x] `detectColorFamily` classe correctement des teintes représentatives des 12 familles (dont Violet `#5B2C8A`, Rouge `#C8242C`, Jaune `#F4C81E`, Marron `#7A4322`, Peau `#D89E7C`, Blanc/Os `#E8DEC4`, Gris/Noir `#2A2D34`).
- [x] `computeColorShadeGuide("#5B2C8A")` (Violet) retourne 8 nuances (5 valeurs + 3 caractères), avec `very_dark` et `dark` plus sombres que la base, `light` et `very_light` plus claires que la base, et des recettes concrètes (ex. Bleu Outremer / Noir pour foncer, Ivoire / Chair / Blanc pour éclaircir, Magenta/Rouge pour réchauffer, Jaune/Gris pour désaturer).
- [x] Pour les 12 familles, `computeColorShadeGuide` produit des `predictedHex` valides `#RRGGBB`, des ratios non vides, et un `pitfallWarning` spécifique (ex. avertissement Blanc pur sur Rouge, Noir pur sur Jaune).
- [x] Si `ownedPaints` ne contient pas l'additif recommandé (ex. kit 6 primaires sans `imperial_magenta`), `computeColorShadeGuide` signale l'additif manquant et fournit un repli calculé avec les peintures possédées.
- [x] `MiniaturePaintModal` monte le 7ᵉ onglet `Teintes & Mélanges` (`MiniaturePaintShadesTab`), `studio-standalone-shell.tsx` accepte `initialTab === "shades"`, et les suites `npm run typecheck`, `npm run lint`, `node --test tests/miniature-paint-*.test.mjs` passent à 0 erreur / 0 warning.

## 4. Découpage & Suivi des Tranches

- [x] **T1 — Moteur chromatique « Teintes & Mélanges » + Tests unitaires**
  `[Two-Way] · [Static] · [~340 lines / 2 files] · [Seams checked: Yes]`
  - Créer `frontend/lib/miniature-paint-shades.ts` (12 familles, `detectColorFamily`, `computeColorShadeGuide`, repli `ownedPaints`).
  - Créer `frontend/tests/miniature-paint-shades.test.mjs` couvrant les 12 familles, les invariants de luminance, le violet/rouge/jaune/noir/blanc, et le repli kit 6 primaires.
- [x] **T2 — Interface `MiniaturePaintShadesTab`, câblage 7ᵉ onglet & Vérification**
  `[Two-Way] · [Runtime] · [~350 lines / 6 files] · [Seams checked: Yes]`
  - Créer `frontend/components/miniature-paint-shades-tab.tsx`.
  - Câbler l'onglet `shades` dans `frontend/components/miniature-paint-modal.tsx` et `frontend/components/studio-standalone-shell.tsx`.
  - Ajouter les styles dédiés dans `frontend/components/miniature-paint-modal.module.css`.
  - Mettre à jour `frontend/tests/miniature-paint-studio.test.mjs`.
  - Exécuter `npm run typecheck`, `npm run lint`, `node --test tests/miniature-paint-*.test.mjs` et fusionner les deltas dans `specs/08-creative-studios-media.md` + `HANDOFF.md`.

## 5. Journal de Preuves

- **T1 & T2** :
  - Fichiers créés : `frontend/lib/miniature-paint-shades.ts`, `frontend/components/miniature-paint-shades-tab.tsx`, `frontend/tests/miniature-paint-shades.test.mjs`.
  - Fichiers modifiés : `frontend/components/miniature-paint-modal.tsx`, `frontend/components/miniature-paint-modal.module.css`, `frontend/components/studio-standalone-shell.tsx`, `frontend/tests/miniature-paint-studio.test.mjs`, `specs/08-creative-studios-media.md`.
  - Commandes vérifiées :
    - `cd frontend && npm run typecheck` → `0 erreur`
    - `cd frontend && npx eslint --max-warnings 0 lib/miniature-paint-shades.ts components/miniature-paint-shades-tab.tsx components/miniature-paint-modal.tsx components/studio-standalone-shell.tsx` → `0 erreur, 0 warning`
    - `cd frontend && node --test tests/miniature-paint-*.test.mjs` → `16/16 pass`

## 6. Prochaine Tranche

Aucune — plan terminé et fusionné dans `specs/08-creative-studios-media.md`.
